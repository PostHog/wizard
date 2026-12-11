/**
 * Startup recovery shim for `.claude/settings*` backups orphaned by a killed v3.4.x run.
 * Kept for one minor release past 3.4.x — remove once >= 3.6.0.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import path from 'path';
import { analytics } from '@utils/analytics';
import { writeFileAtomic } from '@utils/atomic-write';

interface BackupRecord {
  claudeDir: string;
  dev: number;
  ino: number;
  pid: number;
  files: { name: string; mode: number }[];
}

const RECORD_FILE = 'record.json';
const VALID_NAMES = new Set(['settings.json', 'settings']);

function pathPresent(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function matchesClaudeDir(
  claudeDir: string,
  record: BackupRecord,
  homeDir: string,
): boolean {
  try {
    const stat = fs.lstatSync(claudeDir);
    if (
      !stat.isDirectory() ||
      stat.dev !== record.dev ||
      stat.ino !== record.ino
    ) {
      return false;
    }
    const homeClaude = path.join(homeDir, '.claude');
    return (
      !fs.existsSync(homeClaude) ||
      fs.realpathSync(claudeDir) !== fs.realpathSync(homeClaude)
    );
  } catch {
    return false;
  }
}

export function recoverOrphanedSettingsBackups(
  installDir: string,
  homeDir: string = os.homedir(),
): void {
  const claudeDir = path.join(installDir, '.claude');
  const key = crypto
    .createHash('sha256')
    .update(path.resolve(claudeDir))
    .digest('hex')
    .slice(0, 32);
  const store = path.join(homeDir, '.posthog-wizard', 'settings-backups', key);
  let record: BackupRecord;
  try {
    record = JSON.parse(
      fs.readFileSync(path.join(store, RECORD_FILE), 'utf-8'),
    ) as BackupRecord;
  } catch {
    return;
  }
  if (
    !record ||
    !Number.isInteger(record.pid) ||
    record.pid <= 0 ||
    record.pid === process.pid ||
    processAlive(record.pid) ||
    !Array.isArray(record.files) ||
    !matchesClaudeDir(claudeDir, record, homeDir)
  ) {
    return;
  }

  let restored = 0;
  const left: BackupRecord['files'] = [];
  for (const file of record.files) {
    if (!VALID_NAMES.has(file.name)) continue;
    const original = path.join(claudeDir, file.name);
    const saved = path.join(store, file.name);
    if (pathPresent(original)) {
      left.push(file);
      continue;
    }
    try {
      writeFileAtomic(original, fs.readFileSync(saved, 'utf-8'), {
        mode: file.mode,
      });
      fs.rmSync(saved, { force: true });
      restored += 1;
    } catch (error) {
      left.push(file);
      analytics.captureException(error);
    }
  }
  try {
    if (left.length > 0) {
      writeFileAtomic(
        path.join(store, RECORD_FILE),
        JSON.stringify({ ...record, files: left }),
        { mode: 0o600 },
      );
    } else {
      fs.rmSync(store, { recursive: true, force: true });
    }
    if (restored > 0) {
      analytics.wizardCapture('recovered-orphaned-settings');
    }
  } catch (error) {
    analytics.captureException(error);
  }
}
