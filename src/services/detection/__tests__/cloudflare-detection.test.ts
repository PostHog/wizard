import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  detectCloudflareTarget,
  fetchCloudflareReference,
} from '@services/detection/cloudflare-detection';
import { CONTEXT_MILL_URL } from '@shared/constants';
import { resetOriginPreference } from '@shared/fetch-retry';
import { analytics } from '@utils/analytics';

vi.mock('@utils/debug');

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cloudflare-detect-'));
}

function cleanup(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

function writePackageJson(dir: string, pkg: Record<string, unknown>): void {
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg));
}

describe('detectCloudflareTarget', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
  });
  afterEach(() => cleanup(tmpDir));

  it('returns false for an empty directory', async () => {
    expect(await detectCloudflareTarget(tmpDir)).toBe(false);
  });

  // -------------------------------------------------------------------------
  // Criterion 1: wrangler config files
  // -------------------------------------------------------------------------

  describe('wrangler config detection', () => {
    it('detects wrangler.toml', async () => {
      fs.writeFileSync(path.join(tmpDir, 'wrangler.toml'), 'name = "app"');
      expect(await detectCloudflareTarget(tmpDir)).toBe(true);
    });

    it('detects wrangler.jsonc', async () => {
      fs.writeFileSync(path.join(tmpDir, 'wrangler.jsonc'), '{}');
      expect(await detectCloudflareTarget(tmpDir)).toBe(true);
    });

    it('detects wrangler.json', async () => {
      fs.writeFileSync(path.join(tmpDir, 'wrangler.json'), '{}');
      expect(await detectCloudflareTarget(tmpDir)).toBe(true);
    });

    it('detects wrangler config even when package.json is missing', async () => {
      fs.writeFileSync(path.join(tmpDir, 'wrangler.toml'), 'name = "app"');
      expect(await detectCloudflareTarget(tmpDir)).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // Criterion 2: Cloudflare adapter/platform packages
  // -------------------------------------------------------------------------

  describe('package dependency detection', () => {
    it.each([
      '@react-router/cloudflare',
      '@astrojs/cloudflare',
      '@sveltejs/adapter-cloudflare',
      '@sveltejs/adapter-cloudflare-workers',
      '@cloudflare/workers-types',
      'wrangler',
    ])('detects %s in dependencies', async (pkgName) => {
      writePackageJson(tmpDir, { dependencies: { [pkgName]: '^1.0.0' } });
      expect(await detectCloudflareTarget(tmpDir)).toBe(true);
    });

    it('detects Cloudflare package in devDependencies', async () => {
      writePackageJson(tmpDir, {
        devDependencies: { wrangler: '^3.0.0' },
      });
      expect(await detectCloudflareTarget(tmpDir)).toBe(true);
    });

    it('returns false when no Cloudflare packages are present', async () => {
      writePackageJson(tmpDir, {
        dependencies: { react: '^19.0.0', next: '^15.0.0' },
      });
      expect(await detectCloudflareTarget(tmpDir)).toBe(false);
    });

    it('returns false for an invalid package.json', async () => {
      fs.writeFileSync(path.join(tmpDir, 'package.json'), 'not json');
      expect(await detectCloudflareTarget(tmpDir)).toBe(false);
    });

    it('does not match packages whose names merely contain "cloudflare"', async () => {
      writePackageJson(tmpDir, {
        dependencies: { 'some-cloudflare-lookalike': '^1.0.0' },
      });
      expect(await detectCloudflareTarget(tmpDir)).toBe(false);
    });
  });
});

describe('fetchCloudflareReference', () => {
  const BASE = `${CONTEXT_MILL_URL}/releases/latest/download`;
  const fetchMock = vi.fn<typeof fetch>();
  const guideDownloads = () =>
    fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith('/cloudflare-workers.md'),
    );

  beforeEach(() => {
    resetOriginPreference();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetOriginPreference();
  });

  it.each(['', ' \n '])('returns null for the empty body %j', async (body) => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response(body)));

    expect(await fetchCloudflareReference(BASE, true)).toBeNull();
  });

  it.each([true, false])(
    'falls back to the second origin, reporting it: %s',
    async (mayReport) => {
      const capture = vi
        .spyOn(analytics, 'wizardCapture')
        .mockImplementation(() => undefined);
      fetchMock.mockImplementation((url) =>
        Promise.resolve(
          String(url).startsWith(BASE)
            ? new Response('', { status: 503 })
            : new Response('guide'),
        ),
      );

      expect(await fetchCloudflareReference(BASE, mayReport)).toBe('guide');
      const events = capture.mock.calls.map(([event]) => event);
      expect(events.includes('skills fetch failed over')).toBe(mayReport);
    },
  );

  it('waits at most 20 seconds when both origins hang', async () => {
    vi.spyOn(analytics, 'wizardCapture').mockImplementation(() => undefined);
    let waited = 0;
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      waited += ms;
      return AbortSignal.abort(new Error('timed out'));
    });
    fetchMock.mockImplementation((_url, init) =>
      Promise.reject(init?.signal?.reason),
    );

    expect(await fetchCloudflareReference(BASE, true)).toBeNull();
    expect(guideDownloads()).toHaveLength(2);
    expect(waited).toBeLessThanOrEqual(20_000);
  });
});
