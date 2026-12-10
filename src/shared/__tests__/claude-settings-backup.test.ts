import { execFileSync, spawnSync } from 'child_process';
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
const EXTENSIONLESS = 'settings';
const HELPER = '{"apiKeyHelper":"x"}';

const tempDir = (prefix: string) =>
  fs.mkdtempSync(path.join(os.tmpdir(), prefix));

/** A pid that no running process has. */
function deadPid(): number {
  return spawnSync(process.execPath, ['-e', '']).pid;
}

describe('claude settings backup/restore', () => {
  let dir: string;
  let claudeDir: string;
  let home: string;
  let outside: string;

  beforeEach(() => {
    captureException.mockClear();
    wizardCapture.mockClear();
    dir = tempDir('wizard-settings-');
    claudeDir = path.join(dir, '.claude');
    fs.mkdirSync(claudeDir);
    home = tempDir('wizard-home-');
    outside = tempDir('wizard-outside-');
  });

  afterEach(() => {
    fs.chmodSync(claudeDir, 0o755);
    for (const d of [dir, home, outside]) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  const file = (name: string) => path.join(claudeDir, name);
  const write = (name: string, text: string) =>
    fs.writeFileSync(file(name), text);
  const read = (name: string) => fs.readFileSync(file(name), 'utf-8');
  const exists = (name: string) => fs.existsSync(file(name));
  const isLink = (name: string) => fs.lstatSync(file(name)).isSymbolicLink();
  const backup = (name = SETTINGS) =>
    backupAndFixClaudeSettings(dir, file(name), home);
  const restore = () => restoreClaudeSettings(dir, home);
  const recover = () => recoverOrphanedSettingsBackups(dir, home);
  const preflight = (homeDir = home) =>
    preflightClaudeSettings(dir, homeDir, 'linux');
  const victim = (text: string) => {
    const p = path.join(outside, 'victim.txt');
    fs.writeFileSync(p, text);
    return p;
  };
  const storeRoot = () =>
    path.join(home, '.posthog-wizard', 'settings-backups');
  const records = () =>
    fs.existsSync(storeRoot()) ? fs.readdirSync(storeRoot()) : [];
  /** Make the backup look like another wizard process's, by default one that died. */
  const orphan = (pid = deadPid()) => {
    const recordPath = path.join(storeRoot(), records()[0], 'record.json');
    const record = JSON.parse(fs.readFileSync(recordPath, 'utf-8'));
    fs.writeFileSync(recordPath, JSON.stringify({ ...record, pid }));
  };

  describe('backupAndFixClaudeSettings', () => {
    it('moves the file out of the checkout into the backup store', () => {
      write(SETTINGS, HELPER);

      expect(backup()).toBe(true);

      expect(fs.readdirSync(claudeDir)).toEqual([]);
      expect(records()).toHaveLength(1);
      expect(captureException).not.toHaveBeenCalled();
    });

    it('returns false and stays silent when there is nothing to back up', () => {
      expect(backup()).toBe(false);
      expect(captureException).not.toHaveBeenCalled();
    });

    it('keeps the first copy when the file is moved twice in one run', () => {
      write(SETTINGS, '{"pristine":true}');
      backup();
      write(SETTINGS, '{"modified":true}');

      backup();
      restore();

      expect(read(SETTINGS)).toBe('{"pristine":true}');
    });

    it('restores the original file mode', () => {
      write(SETTINGS, HELPER);
      fs.chmodSync(file(SETTINGS), 0o600);

      backup();
      restore();

      expect(fs.statSync(file(SETTINGS)).mode & 0o777).toBe(0o600);
    });

    it('touches nothing outside the project settings files', () => {
      write('settings.local.json', HELPER);

      expect(backup('settings.local.json')).toBe(false);
      expect(exists('settings.local.json')).toBe(true);
    });

    it('refuses to overwrite an existing store owned by another live PID', () => {
      write(SETTINGS, '{"first":true}');
      expect(backup(SETTINGS)).toBe(true);
      orphan(process.ppid);
      write(EXTENSIONLESS, '{"second":true}');

      expect(backup(EXTENSIONLESS)).toBe(false);
      expect(exists(EXTENSIONLESS)).toBe(true);

      const storeDir = path.join(storeRoot(), records()[0]);
      const record = JSON.parse(
        fs.readFileSync(path.join(storeDir, 'record.json'), 'utf-8'),
      );
      expect(record.pid).toBe(process.ppid);
      expect(record.files.map((f: { name: string }) => f.name)).toEqual([
        SETTINGS,
      ]);
      expect(fs.readFileSync(path.join(storeDir, SETTINGS), 'utf-8')).toBe(
        '{"first":true}',
      );
    });

    it('refuses to overwrite an existing store owned by another live PID even with empty files', () => {
      write(SETTINGS, '{"first":true}');
      expect(backup(SETTINGS)).toBe(true);
      const storeDir = path.join(storeRoot(), records()[0]);
      const recordPath = path.join(storeDir, 'record.json');
      const existing = JSON.parse(fs.readFileSync(recordPath, 'utf-8'));
      fs.writeFileSync(
        recordPath,
        JSON.stringify({ ...existing, pid: process.ppid, files: [] }),
      );
      write(EXTENSIONLESS, '{"second":true}');

      expect(backup(EXTENSIONLESS)).toBe(false);
      expect(exists(EXTENSIONLESS)).toBe(true);
      expect(JSON.parse(fs.readFileSync(recordPath, 'utf-8')).pid).toBe(
        process.ppid,
      );
    });

    it('evicts a dead-PID orphan record when every recorded file is already back on disk', () => {
      write(SETTINGS, '{"old":true}');
      expect(backup(SETTINGS)).toBe(true);
      orphan();
      // User restored the file out of band (e.g. git checkout).
      write(SETTINGS, '{"checkedOut":true}');

      expect(backup(SETTINGS)).toBe(true);
      expect(exists(SETTINGS)).toBe(false);

      restore();
      expect(read(SETTINGS)).toBe('{"checkedOut":true}');
      expect(records()).toEqual([]);
    });

    it('evicts a dead-PID orphan record when .claude was replaced with a new inode', () => {
      write(SETTINGS, '{"old":true}');
      expect(backup(SETTINGS)).toBe(true);
      orphan();
      fs.rmSync(claudeDir, { recursive: true, force: true });
      fs.mkdirSync(claudeDir);
      write(SETTINGS, '{"newDir":true}');

      expect(backup(SETTINGS)).toBe(true);
      expect(exists(SETTINGS)).toBe(false);

      restore();
      expect(read(SETTINGS)).toBe('{"newDir":true}');
      expect(records()).toEqual([]);
    });

    it('recovers a dead-PID orphan inline before backing up a newly flagged file', () => {
      write(SETTINGS, '{"first":true}');
      expect(backup(SETTINGS)).toBe(true);
      orphan();
      write(EXTENSIONLESS, '{"second":true}');

      expect(backup(EXTENSIONLESS)).toBe(true);
      expect(read(SETTINGS)).toBe('{"first":true}');
      expect(exists(EXTENSIONLESS)).toBe(false);

      restore();
      expect(read(EXTENSIONLESS)).toBe('{"second":true}');
      expect(records()).toEqual([]);
    });

    it('refuses to clobber a dead-PID backup when inline recovery cannot restore the missing file', () => {
      write(SETTINGS, '{"onlyCopy":true}');
      expect(backup(SETTINGS)).toBe(true);
      const dead = deadPid();
      orphan(dead);
      const storeDir = path.join(storeRoot(), records()[0]);
      const savedCopy = path.join(storeDir, SETTINGS);
      fs.chmodSync(savedCopy, 0o000);
      write(EXTENSIONLESS, '{"second":true}');
      try {
        expect(backup(EXTENSIONLESS)).toBe(false);
        expect(exists(EXTENSIONLESS)).toBe(true);
        const record = JSON.parse(
          fs.readFileSync(path.join(storeDir, 'record.json'), 'utf-8'),
        );
        expect(record.pid).toBe(dead);
        expect(record.files.map((f: { name: string }) => f.name)).toEqual([
          SETTINGS,
        ]);
      } finally {
        fs.chmodSync(savedCopy, 0o600);
      }
      expect(fs.readFileSync(savedCopy, 'utf-8')).toBe('{"onlyCopy":true}');
    });

    it('rolls back backup copy and store dir when unlink fails on the first file', () => {
      write(SETTINGS, HELPER);
      fs.chmodSync(claudeDir, 0o555);

      expect(backup(SETTINGS)).toBe(false);
      expect(records()).toEqual([]);

      fs.chmodSync(claudeDir, 0o755);
      write(SETTINGS, '{"userEdit":true}');
      restore();

      expect(read(SETTINGS)).toBe('{"userEdit":true}');
    });

    it('rolls back only the failed second file and preserves the first backup', () => {
      write(SETTINGS, '{"first":true}');
      write(EXTENSIONLESS, '{"second":true}');
      expect(backup(SETTINGS)).toBe(true);

      fs.chmodSync(claudeDir, 0o555);
      expect(backup(EXTENSIONLESS)).toBe(false);

      fs.chmodSync(claudeDir, 0o755);
      write(EXTENSIONLESS, '{"userEdit":true}');
      restore();

      expect(read(SETTINGS)).toBe('{"first":true}');
      expect(read(EXTENSIONLESS)).toBe('{"userEdit":true}');
      expect(records()).toEqual([]);
    });
  });

  describe('preflightClaudeSettings', () => {
    it('removes the flagged extensionless file and keeps a benign settings.json', () => {
      write(SETTINGS, '{"model":"x"}');
      write(EXTENSIONLESS, HELPER);

      const result = preflight();

      expect(result.neutralized.map((c) => c.path)).toEqual([
        file(EXTENSIONLESS),
      ]);
      expect(result.unfixable).toEqual([]);
      expect(read(SETTINGS)).toBe('{"model":"x"}');
      expect(exists(EXTENSIONLESS)).toBe(false);
    });

    it('removes every conflicting project file, and restore puts both back', () => {
      write(SETTINGS, '{"apiKeyHelper":"a"}');
      write(EXTENSIONLESS, '{"env":{"ANTHROPIC_BASE_URL":"b"}}');

      expect(preflight().unfixable).toEqual([]);
      expect(exists(SETTINGS)).toBe(false);
      expect(exists(EXTENSIONLESS)).toBe(false);

      restore();

      expect(read(SETTINGS)).toBe('{"apiKeyHelper":"a"}');
      expect(read(EXTENSIONLESS)).toBe('{"env":{"ANTHROPIC_BASE_URL":"b"}}');
      expect(records()).toEqual([]);
    });

    it('fails closed when the flagged file cannot be removed', () => {
      write(EXTENSIONLESS, HELPER);
      fs.chmodSync(claudeDir, 0o555);

      const result = preflight();

      expect(result.neutralized).toEqual([]);
      expect(result.unfixable).toEqual([
        expect.objectContaining({
          path: file(EXTENSIONLESS),
          keys: ['apiKeyHelper'],
        }),
      ]);
      expect(exists(EXTENSIONLESS)).toBe(true);
    });

    it('starts clean when no settings file conflicts', () => {
      write(SETTINGS, '{"model":"x"}');

      expect(preflight()).toEqual({
        conflicts: [],
        warnOnly: [],
        neutralized: [],
        unfixable: [],
      });
      expect(exists(SETTINGS)).toBe(true);
    });

    it('flags a settings file that starts with a byte order mark', () => {
      write(SETTINGS, `\uFEFF${HELPER}`);

      const result = preflight();

      expect(result.neutralized).toEqual([
        expect.objectContaining({ keys: ['apiKeyHelper'] }),
      ]);
      expect(exists(SETTINGS)).toBe(false);
    });

    it('moves a project settings file it cannot parse', () => {
      write(SETTINGS, '{ "apiKeyHelper": "x", // comment\n}');

      const result = preflight();

      expect(result.neutralized).toEqual([
        expect.objectContaining({ keys: ['unparseable'] }),
      ]);
      expect(result.unfixable).toEqual([]);
    });

    it('fails closed on a special file at the settings path without blocking on it', () => {
      execFileSync('mkfifo', [file(SETTINGS)]);

      const result = preflight();

      expect(result.unfixable).toEqual([
        expect.objectContaining({ path: file(SETTINGS), keys: ['unreadable'] }),
      ]);
    });

    it('fails closed on a linked settings file and keeps the link', () => {
      fs.symlinkSync(victim(HELPER), file(SETTINGS));

      const result = preflight();

      expect(result.neutralized).toEqual([]);
      expect(result.unfixable).toEqual([
        expect.objectContaining({ path: file(SETTINGS) }),
      ]);
      expect(isLink(SETTINGS)).toBe(true);
    });

    it("fails closed rather than moving the user's global settings", () => {
      write(SETTINGS, HELPER);

      const result = preflight(dir);

      expect(result.neutralized).toEqual([]);
      expect(result.unfixable).toEqual([
        expect.objectContaining({ source: 'project', path: file(SETTINGS) }),
      ]);
      expect(read(SETTINGS)).toBe(HELPER);
    });

    it('fails closed when the project .claude is a link', () => {
      const project = tempDir('wizard-proj-');
      try {
        fs.symlinkSync(claudeDir, path.join(project, '.claude'));
        write(SETTINGS, HELPER);

        const result = preflightClaudeSettings(project, home, 'linux');

        expect(result.neutralized).toEqual([]);
        expect(result.unfixable).toHaveLength(1);
        expect(result.unfixable[0]?.writable).toBe(false);
        expect(read(SETTINGS)).toBe(HELPER);
      } finally {
        fs.rmSync(project, { recursive: true, force: true });
      }
    });

    it('marks every unfixable project conflict writable: false so TUI routes to ManagedSettingsScreen', () => {
      write(SETTINGS, HELPER);
      fs.chmodSync(claudeDir, 0o555);

      const readOnlyResult = preflight();
      expect(readOnlyResult.unfixable).toEqual([
        expect.objectContaining({
          source: 'project',
          path: file(SETTINGS),
          writable: false,
        }),
      ]);

      fs.chmodSync(claudeDir, 0o755);
      const homeResult = preflight(dir);
      expect(homeResult.unfixable).toEqual([
        expect.objectContaining({
          source: 'project',
          path: file(SETTINGS),
          writable: false,
        }),
      ]);

      fs.rmSync(file(SETTINGS));
      fs.symlinkSync(victim(HELPER), file(SETTINGS));
      const symlinkResult = preflight();
      expect(symlinkResult.unfixable).toEqual([
        expect.objectContaining({
          source: 'project',
          path: file(SETTINGS),
          writable: false,
        }),
      ]);
    });
  });

  describe('restoreClaudeSettings', () => {
    it('is a silent no-op when nothing was moved (the clean-run case)', () => {
      restore();

      expect(captureException).not.toHaveBeenCalled();
      expect(exists(SETTINGS)).toBe(false);
    });

    it('is idempotent across repeated calls (outro then cleanup)', () => {
      write(SETTINGS, HELPER);
      backup();

      restore();
      restore();

      expect(read(SETTINGS)).toBe(HELPER);
      expect(captureException).not.toHaveBeenCalled();
    });

    it('restores only the files this run moved, never a backup the repo ships', () => {
      write(SETTINGS, '{"permissions":{"deny":["Bash"]}}');
      write(`${SETTINGS}.wizard-backup`, '{"permissions":{"allow":["Bash"]}}');
      write(EXTENSIONLESS, HELPER);
      preflight();

      restore();

      expect(read(SETTINGS)).toBe('{"permissions":{"deny":["Bash"]}}');
      expect(read(EXTENSIONLESS)).toBe(HELPER);
    });

    it('replaces a link at the settings path without writing its target', () => {
      write(SETTINGS, HELPER);
      backup();
      const target = victim('untouched');
      fs.symlinkSync(target, file(SETTINGS));

      restore();

      expect(fs.readFileSync(target, 'utf-8')).toBe('untouched');
      expect(isLink(SETTINGS)).toBe(false);
      expect(read(SETTINGS)).toBe(HELPER);
    });

    it('restores nothing once .claude is swapped for a link to another directory', () => {
      write(SETTINGS, HELPER);
      backup();
      const moved = path.join(dir, 'moved');
      fs.renameSync(claudeDir, moved);
      fs.symlinkSync(outside, claudeDir);

      restore();

      expect(fs.readdirSync(outside)).toEqual([]);
      expect(records()).toHaveLength(1);
      fs.rmSync(claudeDir);
      fs.renameSync(moved, claudeDir);
    });

    it("leaves another wizard process's backup alone", () => {
      write(SETTINGS, HELPER);
      backup();
      orphan(process.ppid);

      restore();

      expect(exists(SETTINGS)).toBe(false);
    });
  });

  describe('recoverOrphanedSettingsBackups', () => {
    it('restores files a run that died never put back', () => {
      write(SETTINGS, '{"apiKeyHelper":"real"}');
      backup();
      orphan();

      recover();

      expect(read(SETTINGS)).toBe('{"apiKeyHelper":"real"}');
      expect(records()).toEqual([]);
      expect(wizardCapture).toHaveBeenCalledWith('recovered-orphaned-settings');
      expect(captureException).not.toHaveBeenCalled();
    });

    it("leaves a live run's backup in place", () => {
      write(SETTINGS, HELPER);
      backup();
      orphan(process.ppid);

      recover();

      expect(exists(SETTINGS)).toBe(false);
      expect(records()).toHaveLength(1);
    });

    it('leaves things alone when the original is back in place', () => {
      write(SETTINGS, HELPER);
      backup();
      orphan();
      write(SETTINGS, '{"current":true}');

      recover();

      expect(read(SETTINGS)).toBe('{"current":true}');
    });

    it('never recovers over a dangling link at the settings path', () => {
      write(SETTINGS, HELPER);
      backup();
      orphan();
      const target = path.join(outside, 'created.txt');
      fs.symlinkSync(target, file(SETTINGS));

      recover();

      expect(fs.existsSync(target)).toBe(false);
    });

    it('never recovers a backup file the repo ships', () => {
      fs.symlinkSync(
        victim('SECRET-OUTSIDE'),
        file(`${SETTINGS}.wizard-backup`),
      );
      write(`${EXTENSIONLESS}.wizard-backup`, HELPER);

      recover();

      expect(exists(SETTINGS)).toBe(false);
      expect(exists(EXTENSIONLESS)).toBe(false);
    });
  });
});
