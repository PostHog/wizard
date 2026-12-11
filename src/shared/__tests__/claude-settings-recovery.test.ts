import { spawnSync } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { recoverOrphanedSettingsBackups } from '@shared/claude-settings-recovery';

vi.mock('@utils/analytics', () => ({
  analytics: { captureException: vi.fn(), wizardCapture: vi.fn() },
}));

function seedOrphan(
  installDir: string,
  homeDir: string,
  pid: number,
  content: string,
): string {
  const claudeDir = path.join(installDir, '.claude');
  fs.mkdirSync(claudeDir, { recursive: true });
  const stat = fs.lstatSync(claudeDir);
  const key = crypto
    .createHash('sha256')
    .update(path.resolve(claudeDir))
    .digest('hex')
    .slice(0, 32);
  const store = path.join(homeDir, '.posthog-wizard', 'settings-backups', key);
  fs.mkdirSync(store, { recursive: true });
  fs.writeFileSync(path.join(store, 'settings.json'), content, 'utf-8');
  fs.writeFileSync(
    path.join(store, 'record.json'),
    JSON.stringify({
      claudeDir,
      dev: stat.dev,
      ino: stat.ino,
      pid,
      files: [{ name: 'settings.json', mode: 0o644 }],
    }),
  );
  return store;
}

describe('recoverOrphanedSettingsBackups', () => {
  let installDir: string;
  let homeDir: string;

  beforeEach(() => {
    installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-rec-proj-'));
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-rec-home-'));
  });

  afterEach(() => {
    fs.rmSync(installDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  it('restores orphaned backup from a dead pid and removes the backup store', () => {
    const deadPid = spawnSync(process.execPath, ['-e', '']).pid;
    const store = seedOrphan(installDir, homeDir, deadPid, '{"a":1}');

    recoverOrphanedSettingsBackups(installDir, homeDir);

    const target = path.join(installDir, '.claude', 'settings.json');
    expect(fs.readFileSync(target, 'utf-8')).toBe('{"a":1}');
    expect(fs.existsSync(store)).toBe(false);
  });

  it('skips restore when the owning pid is still alive', () => {
    const store = seedOrphan(installDir, homeDir, process.ppid, '{"a":1}');

    recoverOrphanedSettingsBackups(installDir, homeDir);

    expect(
      fs.existsSync(path.join(installDir, '.claude', 'settings.json')),
    ).toBe(false);
    expect(fs.existsSync(store)).toBe(true);
  });

  it('skips restore when the target file already exists', () => {
    const deadPid = spawnSync(process.execPath, ['-e', '']).pid;
    const store = seedOrphan(installDir, homeDir, deadPid, '{"old":true}');
    const target = path.join(installDir, '.claude', 'settings.json');
    fs.writeFileSync(target, '{"current":true}', 'utf-8');

    recoverOrphanedSettingsBackups(installDir, homeDir);

    expect(fs.readFileSync(target, 'utf-8')).toBe('{"current":true}');
    expect(fs.existsSync(store)).toBe(true);
  });

  it('refuses restore when .claude was replaced with a symlink', () => {
    const deadPid = spawnSync(process.execPath, ['-e', '']).pid;
    const store = seedOrphan(installDir, homeDir, deadPid, '{"a":1}');
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-rec-out-'));
    try {
      const claudeDir = path.join(installDir, '.claude');
      fs.rmSync(claudeDir, { recursive: true, force: true });
      fs.symlinkSync(outside, claudeDir);

      recoverOrphanedSettingsBackups(installDir, homeDir);

      expect(fs.existsSync(path.join(outside, 'settings.json'))).toBe(false);
      expect(fs.existsSync(store)).toBe(true);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
