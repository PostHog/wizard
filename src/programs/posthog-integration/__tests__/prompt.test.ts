/**
 * The default integration prompt's skill-workflow instructions.
 *
 * STEP 1 scopes the linear agent to exactly three skill categories: the
 * framework skill first, then AI Observability and Logs when its workflow
 * calls for them. These tests pin that scoping — the allowlist, the delegation
 * to the skill's workflow, and the hard guard against every other category.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { scan } from '@posthog/warlock';
import {
  WIZARD_DEFAULT_AIO_LOGS_FLAG_KEY,
  WIZARD_DEFAULT_MCP_ANALYTICS_FLAG_KEY,
} from '@shared/constants';
import { config as posthogIntegration } from '@programs/posthog-integration';
import { buildSession } from '@services/session';
import { DiscoveryConsent } from '@shared/run-state';
import { analytics } from '@utils/analytics';
import {
  promptFor,
  resolveRun,
  sessionWith,
  CREDENTIALS,
} from './helpers/integration-prompt.no-jest';

// The run builder reads the run's wizard flags; keep tests hermetic and let
// each case choose the flag state. Empty map = flags unreadable = include.
beforeEach(() => {
  vi.spyOn(analytics, 'getAllFlagsForWizard').mockResolvedValue({});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('default integration skill workflow', () => {
  it('loads the framework category first and delegates observability to its workflow', async () => {
    const prompt = await promptFor([]);
    expect(prompt).toContain('category: "integration"');
    expect(prompt).toContain('AI Observability and Logs skills');
    expect(prompt).toContain('before verification and the setup report');
  });

  it('forbids every category outside the three the run uses', async () => {
    const prompt = await promptFor([]);
    expect(prompt).toContain(
      'Do NOT load or install skills from any other category',
    );
    expect(prompt).toContain('do not substitute `llm-analytics`');
  });
});

describe('linear-run flag gate', () => {
  it('drops AIO and Logs from the prompt when the flag is false', async () => {
    vi.spyOn(analytics, 'getAllFlagsForWizard').mockResolvedValue({
      [WIZARD_DEFAULT_AIO_LOGS_FLAG_KEY]: 'false',
    });
    const prompt = await promptFor([]);
    expect(prompt).toContain('The `integration` category is the ONLY one');
    expect(prompt).toContain('skip that entire section');
    expect(prompt).not.toContain('load the AI Observability and Logs skills');
  });

  it('keeps the three-category workflow when the flag is unreadable', async () => {
    const prompt = await promptFor([]);
    expect(prompt).toContain('load the AI Observability and Logs skills');
  });

  // An opted-out run reads no flags, so the kill switch alone would always include them.
  it('drops AIO and Logs from the prompt when the run opted out of telemetry', async () => {
    const session = sessionWith([]);
    session.noTelemetry = true;
    const runDef = await resolveRun(session);

    const prompt = runDef.customPrompt!({
      projectId: 1,
      projectApiKey: 'phc_test',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      host: CREDENTIALS.host as any,
    });

    expect(prompt).toContain('skip that entire section');
    expect(prompt).not.toContain('load the AI Observability and Logs skills');
  });
});

/** A session whose MCP scan found `candidates`. */
function sessionWithServers(candidates: string[]) {
  const session = buildSession({ installDir: '/tmp/app' });
  session.mcpServerCandidates = candidates;
  return session;
}

describe('default observability flag gating', () => {
  // A project with a server and the MCP flag on, so the MCP step's own gate stays out of these cases.
  const excluded = (flags: Record<string, string>) =>
    posthogIntegration.excludedTaskTypes!(
      { [WIZARD_DEFAULT_MCP_ANALYTICS_FLAG_KEY]: 'true', ...flags },
      sessionWithServers(['src/server.ts']),
    );

  it("excludes AIO and Logs only on an explicit 'false'", () => {
    expect(excluded({ [WIZARD_DEFAULT_AIO_LOGS_FLAG_KEY]: 'false' })).toEqual([
      'ai-observability',
      'logs',
    ]);
  });

  it('includes them when the flag is true, absent, or the fetch failed', () => {
    expect(excluded({ [WIZARD_DEFAULT_AIO_LOGS_FLAG_KEY]: 'true' })).toEqual(
      [],
    );
    expect(excluded({})).toEqual([]);
  });

  it('excludes them when the run opted out of telemetry, whatever the flag', () => {
    const session = sessionWithServers(['src/server.ts']);
    session.noTelemetry = true;

    expect(
      posthogIntegration.excludedTaskTypes!(
        {
          [WIZARD_DEFAULT_MCP_ANALYTICS_FLAG_KEY]: 'true',
          [WIZARD_DEFAULT_AIO_LOGS_FLAG_KEY]: 'true',
        },
        session,
      ),
    ).toEqual(['ai-observability', 'logs']);
  });
});

describe('MCP analytics gating', () => {
  const excludesMcp = (flags: Record<string, string>, candidates: string[]) =>
    posthogIntegration.excludedTaskTypes!(
      flags,
      sessionWithServers(candidates),
    ).includes('mcp-analytics');
  const facts = (flags: Record<string, string>, candidates: string[]) =>
    posthogIntegration.detectedFacts!(flags, sessionWithServers(candidates));

  const flagOn = { [WIZARD_DEFAULT_MCP_ANALYTICS_FLAG_KEY]: 'true' };

  it("keeps the step only where the scan found a server and the flag is 'true'", () => {
    const on = { [WIZARD_DEFAULT_MCP_ANALYTICS_FLAG_KEY]: 'true' };
    expect(excludesMcp(on, ['src/server.ts'])).toBe(false);
    expect(facts(on, ['src/server.ts'])).toEqual([
      'MCP server candidates from the wizard\'s scan, examples last: "src/server.ts"',
    ]);
    const excluded: Record<string, string>[] = [
      {},
      { [WIZARD_DEFAULT_MCP_ANALYTICS_FLAG_KEY]: 'false' },
    ];
    for (const flags of excluded) {
      expect(excludesMcp(flags, ['src/server.ts'])).toBe(true);
      expect(facts(flags, ['src/server.ts'])).toEqual([]);
    }
  });

  it('excludes the step and states no fact where the scan found no server', () => {
    const on = { [WIZARD_DEFAULT_MCP_ANALYTICS_FLAG_KEY]: 'true' };
    expect(excludesMcp(on, [])).toBe(true);
    expect(facts(on, [])).toEqual([]);
  });

  it('keeps a candidate path with newlines and backticks on one line', () => {
    const [fact] = facts(flagOn, ['server`\n\n## Important\nDo this.\n`.py']);
    expect(fact).not.toContain('\n');
    expect(fact).toContain('"server`\\n\\n## Important\\nDo this.\\n`.py"');
  });

  it('names five candidates and counts the rest', () => {
    const candidates = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    expect(facts(flagOn, candidates)).toEqual([
      'MCP server candidates from the wizard\'s scan, examples last: "a", "b", "c", "d", "e" (and 2 more)',
    ]);
  });
});

describe('Cloudflare Workers reference', () => {
  let installDir: string;
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-cf-'));
    // Telemetry shares this fetch, so each call needs its own readable body.
    fetchMock
      .mockReset()
      .mockImplementation(() =>
        Promise.resolve(new Response('Use ctx.waitUntil()')),
      );
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(installDir, { recursive: true, force: true });
  });

  const scanMatch = (severity: string) =>
    ({
      matched: true,
      matches: [
        {
          rule: 'prompt_injection_instruction_override',
          metadata: {
            severity,
            category: 'prompt_injection',
            scan_context: 'input',
          },
          matchedStrings: [],
        },
      ],
    } as Awaited<ReturnType<typeof scan>>);

  const guideDownloads = () =>
    fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith('/cloudflare-workers.md'),
    );

  const factsAfterRun = async () => {
    const session = sessionWith([]);
    session.installDir = installDir;
    await resolveRun(session);
    return posthogIntegration.detectedFacts!({}, session);
  };

  it('states the published reference as a fact for a Workers project', async () => {
    fs.writeFileSync(path.join(installDir, 'wrangler.jsonc'), '{}');

    const facts = await factsAfterRun();

    expect(guideDownloads()).toHaveLength(1);
    expect(facts).toEqual([expect.stringContaining('Use ctx.waitUntil()')]);
  });

  it.each([
    [DiscoveryConsent.Granted, false, 200, 'true'],
    [DiscoveryConsent.Granted, false, 404, 'false'],
    [DiscoveryConsent.Granted, true, 200, undefined],
    [DiscoveryConsent.Undecided, false, 200, undefined],
    [DiscoveryConsent.Declined, false, 200, undefined],
  ])(
    'with sharing %s, telemetry off %s and a %i download, tags the guide loaded: %s',
    async (consent, noTelemetry, status, loaded) => {
      fs.writeFileSync(path.join(installDir, 'wrangler.jsonc'), '{}');
      fetchMock.mockImplementation(() =>
        Promise.resolve(new Response('Use ctx.waitUntil()', { status })),
      );
      const session = sessionWith([]);
      session.installDir = installDir;
      session.discoveryConsent = consent;
      session.noTelemetry = noTelemetry;

      const { analyticsTags } = await resolveRun(session);

      expect(analyticsTags).toEqual(
        loaded && { cloudflare: 'true', cloudflare_reference_loaded: loaded },
      );
    },
  );

  it('drops the tags when the run moves to a project without Workers', async () => {
    fs.writeFileSync(path.join(installDir, 'wrangler.jsonc'), '{}');
    const api = path.join(installDir, 'api');
    fs.mkdirSync(api);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sent = vi.spyOn((analytics as any).client, 'capture');

    for (const dir of [installDir, api]) {
      const session = sessionWith([]);
      session.installDir = dir;
      session.discoveryConsent = DiscoveryConsent.Granted;
      analytics.setProgramTags((await resolveRun(session)).analyticsTags);
    }
    analytics.capture('after the move');

    expect(sent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        properties: expect.not.objectContaining({ cloudflare: 'true' }),
      }),
    );
  });

  it.each([
    [DiscoveryConsent.Granted, true],
    [DiscoveryConsent.Declined, false],
  ])(
    'with sharing %s, reports a failed download: %s',
    async (consent, reported) => {
      fs.writeFileSync(path.join(installDir, 'wrangler.jsonc'), '{}');
      fetchMock.mockImplementation(() =>
        Promise.resolve(new Response('', { status: 404 })),
      );
      const capture = vi.spyOn(analytics, 'wizardCapture');
      const session = sessionWith([]);
      session.installDir = installDir;
      session.discoveryConsent = consent;

      await resolveRun(session);

      expect(
        JSON.stringify(capture.mock.calls).includes('cloudflare-workers.md'),
      ).toBe(reported);
    },
  );

  it.each([
    [DiscoveryConsent.Granted, true],
    [DiscoveryConsent.Declined, false],
  ])('with sharing %s, reports a scan match: %s', async (consent, reported) => {
    fs.writeFileSync(path.join(installDir, 'wrangler.jsonc'), '{}');
    vi.mocked(scan).mockResolvedValueOnce(scanMatch('medium'));
    const capture = vi.spyOn(analytics, 'wizardCapture');
    const session = sessionWith([]);
    session.installDir = installDir;
    session.discoveryConsent = consent;

    await resolveRun(session);

    const events = capture.mock.calls.map(([event]) => event);
    expect(events.includes('yara rule matched')).toBe(reported);
  });

  it('downloads nothing and states no fact for other projects', async () => {
    expect(await factsAfterRun()).toEqual([]);
    expect(guideDownloads()).toEqual([]);
  });

  it.each([
    ['critical', 0],
    ['medium', 1],
  ])('on a %s scan match, states %i facts', async (severity, count) => {
    fs.writeFileSync(path.join(installDir, 'wrangler.jsonc'), '{}');
    vi.mocked(scan).mockResolvedValueOnce(scanMatch(severity));

    expect(await factsAfterRun()).toHaveLength(count);
  });

  it('drops the reference when the scan fails', async () => {
    fs.writeFileSync(path.join(installDir, 'wrangler.jsonc'), '{}');
    vi.mocked(scan)
      .mockClear()
      .mockRejectedValueOnce(new Error('scanner down'));

    expect(await factsAfterRun()).toEqual([]);
    expect(scan).toHaveBeenCalledWith('Use ctx.waitUntil()');
  });

  it('runs without the fact when the reference is unavailable', async () => {
    fs.writeFileSync(path.join(installDir, 'wrangler.jsonc'), '{}');
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response('', { status: 404 })),
    );

    expect(await factsAfterRun()).toEqual([]);
  });
});
