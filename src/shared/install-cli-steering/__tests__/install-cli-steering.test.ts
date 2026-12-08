import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  CLI_STEERING_TARGETS,
  detectTargets,
  findTarget,
  installSteeringSnippet,
} from '@shared/install-cli-steering';

const { existsSync: realExistsSync } = await vi.importActual<
  typeof import('node:fs')
>('node:fs');

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  return { ...real, existsSync: vi.fn(real.existsSync) };
});

describe('install-cli-steering', () => {
  beforeEach(() => {
    vi.mocked(fs.existsSync).mockImplementation(realExistsSync);
  });

  describe('targets', () => {
    it('maps each agent to a global instructions file under the home directory', () => {
      const home = os.homedir();
      expect(findTarget('claude-code')?.instructionsPath()).toBe(
        path.join(home, '.claude', 'CLAUDE.md'),
      );
      expect(findTarget('codex')?.instructionsPath()).toBe(
        path.join(home, '.codex', 'AGENTS.md'),
      );
      expect(findTarget('gemini')?.instructionsPath()).toBe(
        path.join(home, '.gemini', 'GEMINI.md'),
      );
    });

    it('returns undefined for unknown agent ids', () => {
      expect(findTarget('not-an-agent')).toBeUndefined();
    });

    it('detects agents by the presence of their home config directory', () => {
      vi.mocked(fs.existsSync).mockImplementation((target) =>
        String(target).includes(path.join(os.homedir(), '.claude')),
      );

      const detected = detectTargets();
      expect(detected.map((t) => t.id)).toEqual(['claude-code']);
      expect(detected.length).toBeLessThan(CLI_STEERING_TARGETS.length);
    });
  });

  describe('installSteeringSnippet', () => {
    let home: string;

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-steering-'));
    });

    afterEach(() => {
      fs.rmSync(home, { recursive: true, force: true });
    });

    it('creates the file with the hog section, then replaces only the section', () => {
      const file = path.join(home, '.codex', 'AGENTS.md');

      expect(installSteeringSnippet(file)).toEqual({
        success: true,
        filePath: file,
      });

      const created = fs.readFileSync(file, 'utf8');
      expect(created).toMatch(
        /^<!-- posthog:hog:start -->\n## PostHog\n[\s\S]*`hog --help`\n<!-- posthog:hog:end -->\n$/,
      );
      expect(created).toContain(
        'set up PostHog with https://posthog.com/install.sh',
      );
      expect(created).not.toContain('npx');

      fs.writeFileSync(
        file,
        `# Mine\n\n${created.replace('`hog --help`', 'old text')}\nKeep me.\n`,
      );

      installSteeringSnippet(file);

      const updated = fs.readFileSync(file, 'utf8');
      expect(updated.startsWith('# Mine\n\n<!-- posthog:hog:start -->')).toBe(
        true,
      );
      expect(updated).toContain('`hog --help`');
      expect(updated).not.toContain('old text');
      expect(updated.endsWith('<!-- posthog:hog:end -->\n\nKeep me.\n')).toBe(
        true,
      );
    });

    it('leaves a file with only one of the markers alone', () => {
      const file = path.join(home, 'CLAUDE.md');
      fs.writeFileSync(file, '<!-- posthog:hog:start -->\nhalf a section\n');

      const result = installSteeringSnippet(file);

      expect(result).toMatchObject({
        success: false,
        error: expect.stringContaining('only one of the') as string,
      });
      expect(fs.readFileSync(file, 'utf8')).toBe(
        '<!-- posthog:hog:start -->\nhalf a section\n',
      );
    });
  });
});
