import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const { captureException, wizardCapture } = vi.hoisted(() => ({
  captureException: vi.fn(),
  wizardCapture: vi.fn(),
}));

vi.mock('@utils/analytics', () => ({
  analytics: {
    captureException: (...args: unknown[]) => captureException(...args),
    wizardCapture: (...args: unknown[]) => wizardCapture(...args),
  },
}));

import {
  backupAndFixClaudeSettings,
  preflightClaudeSettings,
  restoreClaudeSettings,
  recoverOrphanedSettingsBackups,
} from '@shared/claude-settings';

const SETTINGS = 'settings.json';
const BACKUP = 'settings.json.wizard-backup';

function makeProject(): { dir: string; claudeDir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-settings-'));
  const claudeDir = path.join(dir, '.claude');
  fs.mkdirSync(claudeDir, { recursive: true });
  return { dir, claudeDir };
}

describe('claude settings backup/restore', () => {
  let dir: string;
  let claudeDir: string;

  beforeEach(() => {
    captureException.mockClear();
    wizardCapture.mockClear();
    ({ dir, claudeDir } = makeProject());
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const read = (name: string) =>
    fs.readFileSync(path.join(claudeDir, name), 'utf-8');
  const exists = (name: string) => fs.existsSync(path.join(claudeDir, name));

  describe('backupAndFixClaudeSettings', () => {
    it('moves the original aside and removes it so the SDK skips overrides', () => {
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"apiKeyHelper":"x"}');

      const ok = backupAndFixClaudeSettings(
        dir,
        path.join(claudeDir, SETTINGS),
      );

      expect(ok).toBe(true);
      expect(exists(SETTINGS)).toBe(false);
      expect(read(BACKUP)).toBe('{"apiKeyHelper":"x"}');
      expect(captureException).not.toHaveBeenCalled();
    });

    it('returns false and stays silent when there is nothing to back up', () => {
      const ok = backupAndFixClaudeSettings(
        dir,
        path.join(claudeDir, SETTINGS),
      );

      expect(ok).toBe(false);
      expect(captureException).not.toHaveBeenCalled();
    });

    it('does not clobber a backup an earlier call already wrote', () => {
      fs.writeFileSync(path.join(claudeDir, BACKUP), '{"pristine":true}');
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"modified":true}');

      backupAndFixClaudeSettings(dir, path.join(claudeDir, SETTINGS));

      expect(read(BACKUP)).toBe('{"pristine":true}');
      expect(exists(SETTINGS)).toBe(false);
    });

    it('mirrors the source file mode on the backup so 0600 stays 0600', () => {
      const settingsPath = path.join(claudeDir, SETTINGS);
      fs.writeFileSync(settingsPath, '{"apiKeyHelper":"secret"}');
      fs.chmodSync(settingsPath, 0o600);

      backupAndFixClaudeSettings(dir, path.join(claudeDir, SETTINGS));

      const backupMode = fs.statSync(path.join(claudeDir, BACKUP)).mode & 0o777;
      expect(backupMode).toBe(0o600);
    });

    it("adds *.wizard-backup to .claude/.gitignore so orphans can't be committed", () => {
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"apiKeyHelper":"x"}');

      backupAndFixClaudeSettings(dir, path.join(claudeDir, SETTINGS));

      const gitignore = fs.readFileSync(
        path.join(claudeDir, '.gitignore'),
        'utf-8',
      );
      expect(gitignore).toContain('*.wizard-backup');
    });

    it('does not duplicate the gitignore entry on repeat backups', () => {
      const gitignorePath = path.join(claudeDir, '.gitignore');
      fs.writeFileSync(gitignorePath, '*.wizard-backup\n');
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"apiKeyHelper":"x"}');

      backupAndFixClaudeSettings(dir, path.join(claudeDir, SETTINGS));

      const lines = fs
        .readFileSync(gitignorePath, 'utf-8')
        .split('\n')
        .filter((l) => l.trim() === '*.wizard-backup');
      expect(lines).toHaveLength(1);
    });

    it('appends to an existing .gitignore without a trailing newline', () => {
      const gitignorePath = path.join(claudeDir, '.gitignore');
      fs.writeFileSync(gitignorePath, 'foo');
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"apiKeyHelper":"x"}');

      backupAndFixClaudeSettings(dir, path.join(claudeDir, SETTINGS));

      const gitignore = fs.readFileSync(gitignorePath, 'utf-8');
      expect(gitignore).toBe('foo\n*.wizard-backup\n');
    });

    it('touches nothing outside the project settings files', () => {
      const local = path.join(claudeDir, 'settings.local.json');
      fs.writeFileSync(local, '{"apiKeyHelper":"x"}');

      expect(backupAndFixClaudeSettings(dir, local)).toBe(false);
      expect(exists('settings.local.json')).toBe(true);
    });
  });

  describe('links the repo plants', () => {
    let outside: string;

    beforeEach(() => {
      outside = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-outside-'));
    });

    afterEach(() => {
      fs.rmSync(outside, { recursive: true, force: true });
    });

    const victim = (text: string) => {
      const p = path.join(outside, 'victim.txt');
      fs.writeFileSync(p, text);
      return p;
    };
    const isLink = (name: string) =>
      fs.lstatSync(path.join(claudeDir, name)).isSymbolicLink();

    it('never recovers a backup that is a link, and leaves both paths alone', () => {
      fs.symlinkSync(victim('SECRET-OUTSIDE'), path.join(claudeDir, BACKUP));

      recoverOrphanedSettingsBackups(dir);

      expect(exists(SETTINGS)).toBe(false);
      expect(isLink(BACKUP)).toBe(true);
    });

    it('never recovers over a dangling link at the settings path', () => {
      const target = path.join(outside, 'created.txt');
      fs.symlinkSync(target, path.join(claudeDir, SETTINGS));
      fs.writeFileSync(path.join(claudeDir, BACKUP), '{"orphaned":true}');

      recoverOrphanedSettingsBackups(dir);

      expect(fs.existsSync(target)).toBe(false);
      expect(read(BACKUP)).toBe('{"orphaned":true}');
    });

    it('restore replaces a link at the settings path without writing its target', () => {
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"apiKeyHelper":"x"}');
      expect(
        backupAndFixClaudeSettings(dir, path.join(claudeDir, SETTINGS)),
      ).toBe(true);
      const target = victim('untouched');
      fs.symlinkSync(target, path.join(claudeDir, SETTINGS));

      restoreClaudeSettings(dir);

      expect(fs.readFileSync(target, 'utf-8')).toBe('untouched');
      expect(isLink(SETTINGS)).toBe(false);
      expect(read(SETTINGS)).toBe('{"apiKeyHelper":"x"}');
    });

    it('never backs up through a link at the backup path', () => {
      const target = path.join(outside, 'created.txt');
      fs.symlinkSync(target, path.join(claudeDir, BACKUP));
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"apiKeyHelper":"x"}');

      expect(
        backupAndFixClaudeSettings(dir, path.join(claudeDir, SETTINGS)),
      ).toBe(false);
      expect(fs.existsSync(target)).toBe(false);
      expect(read(SETTINGS)).toBe('{"apiKeyHelper":"x"}');
    });

    it('never writes the gitignore entry through a link', () => {
      const target = victim('untouched');
      fs.symlinkSync(target, path.join(claudeDir, '.gitignore'));
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"apiKeyHelper":"x"}');

      backupAndFixClaudeSettings(dir, path.join(claudeDir, SETTINGS));

      expect(fs.readFileSync(target, 'utf-8')).toBe('untouched');
    });

    it('fails closed on a linked settings file and keeps the link', () => {
      fs.symlinkSync(
        victim('{"apiKeyHelper":"x"}'),
        path.join(claudeDir, SETTINGS),
      );

      const result = preflightClaudeSettings(dir, outside, 'linux');

      expect(result.neutralized).toEqual([]);
      expect(result.unfixable).toEqual([
        expect.objectContaining({ path: path.join(claudeDir, SETTINGS) }),
      ]);
      expect(isLink(SETTINGS)).toBe(true);
    });
  });

  describe('run from the home directory', () => {
    it("fails closed rather than moving the user's global settings", () => {
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"apiKeyHelper":"x"}');

      const result = preflightClaudeSettings(dir, dir, 'linux');

      expect(result.neutralized).toEqual([]);
      expect(result.unfixable).toEqual([
        expect.objectContaining({
          source: 'project',
          path: path.join(claudeDir, SETTINGS),
        }),
      ]);
      expect(read(SETTINGS)).toBe('{"apiKeyHelper":"x"}');
    });

    it('fails closed when the project .claude links to the home .claude', () => {
      const project = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-proj-'));
      try {
        fs.symlinkSync(claudeDir, path.join(project, '.claude'));
        fs.writeFileSync(
          path.join(claudeDir, SETTINGS),
          '{"apiKeyHelper":"x"}',
        );

        const result = preflightClaudeSettings(project, dir, 'linux');

        expect(result.neutralized).toEqual([]);
        expect(result.unfixable).toHaveLength(1);
        expect(read(SETTINGS)).toBe('{"apiKeyHelper":"x"}');
      } finally {
        fs.rmSync(project, { recursive: true, force: true });
      }
    });
  });

  describe('preflightClaudeSettings', () => {
    const EXTENSIONLESS = 'settings';
    let home: string;

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-home-'));
    });

    afterEach(() => {
      fs.chmodSync(claudeDir, 0o755);
      fs.rmSync(home, { recursive: true, force: true });
    });

    const preflight = () => preflightClaudeSettings(dir, home, 'linux');

    it('removes the flagged extensionless file and keeps a benign settings.json', () => {
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"model":"x"}');
      fs.writeFileSync(
        path.join(claudeDir, EXTENSIONLESS),
        '{"apiKeyHelper":"x"}',
      );

      const result = preflight();

      expect(result.neutralized.map((c) => c.path)).toEqual([
        path.join(claudeDir, EXTENSIONLESS),
      ]);
      expect(result.unfixable).toEqual([]);
      expect(read(SETTINGS)).toBe('{"model":"x"}');
      expect(exists(EXTENSIONLESS)).toBe(false);
      expect(read(`${EXTENSIONLESS}.wizard-backup`)).toBe(
        '{"apiKeyHelper":"x"}',
      );
    });

    it('removes every conflicting project file, and restore puts both back', () => {
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"apiKeyHelper":"a"}');
      fs.writeFileSync(
        path.join(claudeDir, EXTENSIONLESS),
        '{"env":{"ANTHROPIC_BASE_URL":"b"}}',
      );

      expect(preflight().unfixable).toEqual([]);
      expect(exists(SETTINGS)).toBe(false);
      expect(exists(EXTENSIONLESS)).toBe(false);

      restoreClaudeSettings(dir);

      expect(read(SETTINGS)).toBe('{"apiKeyHelper":"a"}');
      expect(read(EXTENSIONLESS)).toBe('{"env":{"ANTHROPIC_BASE_URL":"b"}}');
    });

    it('fails closed when the flagged file cannot be removed', () => {
      const flagged = path.join(claudeDir, EXTENSIONLESS);
      fs.writeFileSync(flagged, '{"apiKeyHelper":"x"}');
      fs.chmodSync(claudeDir, 0o555);

      const result = preflight();

      expect(result.neutralized).toEqual([]);
      expect(result.unfixable).toEqual([
        expect.objectContaining({ path: flagged, keys: ['apiKeyHelper'] }),
      ]);
      expect(exists(EXTENSIONLESS)).toBe(true);
    });

    it('starts clean when no settings file conflicts', () => {
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"model":"x"}');

      expect(preflight()).toEqual({
        conflicts: [],
        warnOnly: [],
        neutralized: [],
        unfixable: [],
      });
      expect(exists(SETTINGS)).toBe(true);
    });
  });

  describe('restoreClaudeSettings', () => {
    it('puts the original back and removes the backup', () => {
      fs.writeFileSync(path.join(claudeDir, BACKUP), '{"apiKeyHelper":"x"}');

      restoreClaudeSettings(dir);

      expect(read(SETTINGS)).toBe('{"apiKeyHelper":"x"}');
      expect(exists(BACKUP)).toBe(false);
      expect(wizardCapture).toHaveBeenCalledWith('restored-claude-settings');
    });

    it('is a silent no-op when no backup exists (the clean-run case)', () => {
      restoreClaudeSettings(dir);

      expect(captureException).not.toHaveBeenCalled();
      expect(wizardCapture).not.toHaveBeenCalledWith(
        'restored-claude-settings',
      );
    });

    it('is idempotent across repeated calls (outro then cleanup)', () => {
      fs.writeFileSync(path.join(claudeDir, BACKUP), '{"a":1}');

      restoreClaudeSettings(dir);
      restoreClaudeSettings(dir);

      expect(read(SETTINGS)).toBe('{"a":1}');
      expect(captureException).not.toHaveBeenCalled();
    });
  });

  describe('recoverOrphanedSettingsBackups', () => {
    it('restores a backup orphaned by an interrupted run (backup, no original)', () => {
      fs.writeFileSync(path.join(claudeDir, BACKUP), '{"orphaned":true}');

      recoverOrphanedSettingsBackups(dir);

      expect(read(SETTINGS)).toBe('{"orphaned":true}');
      expect(exists(BACKUP)).toBe(false);
      expect(wizardCapture).toHaveBeenCalledWith('recovered-orphaned-settings');
    });

    it('leaves things alone when the original is still present', () => {
      fs.writeFileSync(path.join(claudeDir, BACKUP), '{"backup":true}');
      fs.writeFileSync(path.join(claudeDir, SETTINGS), '{"current":true}');

      recoverOrphanedSettingsBackups(dir);

      expect(read(SETTINGS)).toBe('{"current":true}');
      expect(read(BACKUP)).toBe('{"backup":true}');
      expect(wizardCapture).not.toHaveBeenCalledWith(
        'recovered-orphaned-settings',
      );
    });

    it('is a no-op when there is no backup at all', () => {
      recoverOrphanedSettingsBackups(dir);

      expect(captureException).not.toHaveBeenCalled();
      expect(exists(SETTINGS)).toBe(false);
    });
  });

  describe('full interrupted-run lifecycle', () => {
    it('a backup then crash then next-run recovery restores the user file', () => {
      fs.writeFileSync(
        path.join(claudeDir, SETTINGS),
        '{"apiKeyHelper":"real"}',
      );

      // Run 1: back up, then the process is killed before restore.
      expect(
        backupAndFixClaudeSettings(dir, path.join(claudeDir, SETTINGS)),
      ).toBe(true);
      expect(exists(SETTINGS)).toBe(false);
      expect(exists(BACKUP)).toBe(true);

      // Run 2: startup recovery heals the orphan.
      recoverOrphanedSettingsBackups(dir);

      expect(read(SETTINGS)).toBe('{"apiKeyHelper":"real"}');
      expect(exists(BACKUP)).toBe(false);
      expect(captureException).not.toHaveBeenCalled();
    });
  });
});
