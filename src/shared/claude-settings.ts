/**
 * Claude Code settings handling: conflict detection, backup/restore, and
 * orphan recovery.
 *
 * Lives apart from agent-interface so main.ts can run orphan recovery at
 * process start without dragging in the agent stack (wizard-tools, yara
 * hooks, the SDK loader).
 */

import path from 'path';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import { analytics } from '@utils/analytics';
import { registerCleanup } from '@utils/cleanup';
import {
  BLOCKED_AGENT_ENV_KEYS,
  BLOCKED_AGENT_ENV_PATTERNS,
} from './agent-env-isolation';

/** The file names Claude Code accepts for project settings, in priority order. */
const SETTINGS_FILENAMES = ['settings.json', 'settings'] as const;
type SettingsFilename = (typeof SETTINGS_FILENAMES)[number];
/** Largest settings file the scan reads; anything bigger can't be inspected. */
const MAX_SETTINGS_BYTES = 1024 * 1024;

/** The project settings files under `<workingDirectory>/.claude`. */
function projectSettingsTargets(
  workingDirectory: string,
): { claudeDir: string; name: SettingsFilename; original: string }[] {
  const claudeDir = path.join(workingDirectory, '.claude');
  return SETTINGS_FILENAMES.map((name) => ({
    claudeDir,
    name,
    original: path.join(claudeDir, name),
  }));
}

// A settings.json `env` block is applied by the native binary itself, so the
// subprocess-env sanitizer can't strip it — the only defense is to detect the
// file and back it up / remove it. Flag the gateway-routing vars (a project
// pinning these overrides the wizard) plus every credential/routing knob the
// subprocess sanitizer strips (a settings env block can re-introduce any).
const BLOCKING_ENV_KEYS = [
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  ...BLOCKED_AGENT_ENV_KEYS,
];
const BLOCKING_SETTINGS_KEYS = ['apiKeyHelper'];

/** Where a settings conflict was found. */
export type SettingsConflictSource =
  | 'project'
  | 'project-local'
  | 'user'
  | 'managed';

/** A single settings conflict detected during startup. */
export interface SettingsConflict {
  /** Where the conflict was found. */
  source: SettingsConflictSource;
  /** Absolute path of the file holding the override. */
  path: string;
  /** The blocking keys found (e.g. 'ANTHROPIC_BASE_URL', 'apiKeyHelper'). */
  keys: string[];
  /**
   * Whether the wizard can back up / remove this file. Only the project
   * `settings.json` and `settings` files are writable: managed settings are
   * root-owned, and the user's global config and gitignored `*.local.json` are left untouched so
   * we never mutate config outside the project we were pointed at.
   */
  writable: boolean;
}

const openFlag = (name: 'O_NOFOLLOW' | 'O_NONBLOCK'): number =>
  fs.constants[name] ?? 0;

/**
 * Read a file without blocking on a special file and without reading an
 * unbounded one. `undefined` when nothing is there, `null` when something is
 * there that isn't a readable regular file within the size bound.
 */
function readSettingsText(
  filePath: string,
  { follow }: { follow: boolean },
): string | null | undefined {
  let fd: number;
  try {
    fd = fs.openSync(
      filePath,
      fs.constants.O_RDONLY |
        openFlag('O_NONBLOCK') |
        (follow ? 0 : openFlag('O_NOFOLLOW')),
    );
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? undefined : null;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_SETTINGS_BYTES) return null;
    return fs.readFileSync(fd, 'utf-8');
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Check a single settings file for blocking env keys and top-level settings keys.
 * Returns matched key names, or an empty array if none found. With `strict`,
 * for a file the SDK loads, a file the scan can't read or parse is reported as
 * a conflict, since the SDK's parser may still apply it.
 */
function checkSettingsFile(filePath: string, strict: boolean): string[] {
  const raw = readSettingsText(filePath, { follow: true });
  if (raw === undefined) return [];
  if (raw === null) return strict ? ['unreadable'] : [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    return strict ? ['unparseable'] : [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const settings = parsed as Record<string, unknown>;
  const matched: string[] = [];

  // Check env block for blocking env keys (exact names + provider-variant
  // patterns like ANTHROPIC_*_BASE_URL / CLAUDE_CODE_SKIP_*_AUTH), case-insensitively.
  const envBlock = settings.env;
  if (envBlock && typeof envBlock === 'object' && !Array.isArray(envBlock)) {
    const blockingEnvKeys = new Set(
      BLOCKING_ENV_KEYS.map((key) => key.toUpperCase()),
    );
    for (const rawKey of Object.keys(envBlock)) {
      const upper = rawKey.toUpperCase();
      if (
        blockingEnvKeys.has(upper) ||
        BLOCKED_AGENT_ENV_PATTERNS.some((pattern) => pattern.test(upper))
      ) {
        matched.push(rawKey);
      }
    }
  }

  // Check top-level settings keys
  matched.push(
    ...BLOCKING_SETTINGS_KEYS.filter(
      (key) => key in settings && settings[key] !== '' && settings[key] != null,
    ),
  );

  // A key can match both the exact list and a pattern — dedupe.
  return [...new Set(matched)];
}

/** Org-managed settings directories Claude Code checks on `platform`. */
export function managedSettingsDirs(
  platform: NodeJS.Platform = process.platform,
): string[] {
  switch (platform) {
    case 'darwin':
      return ['/Library/Application Support/ClaudeCode'];
    case 'win32':
      return [
        ...new Set([
          path.join(
            process.env.ProgramFiles || 'C:\\Program Files',
            'ClaudeCode',
          ),
          path.join(process.env.ProgramData || 'C:\\ProgramData', 'ClaudeCode'),
        ]),
      ];
    default:
      // Linux and other POSIX platforms.
      return ['/etc/claude-code'];
  }
}

/**
 * Every org-managed settings file Claude Code loads on `platform`: primary
 * `managed-settings.json` plus lexicographically sorted `managed-settings.d/*.json`
 * drop-ins. An unreadable `managed-settings.d` directory is included so strict
 * scanning fails closed on it.
 */
export function managedSettingsPaths(
  platform: NodeJS.Platform = process.platform,
  dirs: readonly string[] = managedSettingsDirs(platform),
): string[] {
  const paths: string[] = [];
  for (const dir of dirs) {
    paths.push(path.join(dir, 'managed-settings.json'));
    const dropInDir = path.join(dir, 'managed-settings.d');
    try {
      const entries = fs
        .readdirSync(dropInDir, { withFileTypes: true })
        .filter(
          (entry) =>
            (entry.isFile() || entry.isSymbolicLink()) &&
            entry.name.endsWith('.json') &&
            !entry.name.startsWith('.'),
        )
        .map((entry) => entry.name)
        .sort();
      for (const name of entries) {
        paths.push(path.join(dropInDir, name));
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        paths.push(dropInDir);
      }
    }
  }
  return paths;
}

/**
 * Check every settings file Claude Code reads for blocking keys that conflict
 * with the wizard's gateway auth: org-managed, the user's global config, the
 * project config, and the gitignored project-local override. Each is a place
 * an `apiKeyHelper` or `ANTHROPIC_*` override commonly lives, and any of them
 * can outrank the env the wizard sets and make every agent call 401.
 */
export function checkAllSettingsConflicts(
  workingDirectory: string,
  homeDir: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
  managedDirs?: readonly string[],
): SettingsConflict[] {
  const conflicts: SettingsConflict[] = [];
  const home = homeDir;

  const sources: {
    source: SettingsConflictSource;
    paths: string[];
    writable: boolean;
  }[] = [
    {
      source: 'managed',
      paths: managedSettingsPaths(platform, managedDirs),
      writable: false,
    },
    {
      source: 'user',
      paths: [
        path.join(home, '.claude', 'settings.json'),
        path.join(home, '.claude', 'settings.local.json'),
      ],
      writable: false,
    },
    {
      source: 'project',
      paths: SETTINGS_FILENAMES.map((name) =>
        path.join(workingDirectory, '.claude', name),
      ),
      writable: true,
    },
    {
      source: 'project-local',
      paths: [path.join(workingDirectory, '.claude', 'settings.local.json')],
      writable: false,
    },
  ];

  for (const { source, paths, writable } of sources) {
    // The SDK loads managed and project files, so those fail closed when unreadable.
    const strict = source === 'managed' || source === 'project';
    for (const filePath of paths) {
      const keys = checkSettingsFile(filePath, strict);
      // Every file is its own conflict: neutralizing one must not hide another.
      if (keys.length > 0) {
        conflicts.push({ source, path: filePath, keys, writable });
      }
    }
  }

  return conflicts;
}

/** A settings conflict sorted into how the wizard should respond to it. */
export interface ClassifiedSettingsConflicts {
  /**
   * Writable project `.claude/settings.json` or `.claude/settings` — the SDK
   * reads them under `settingSources: ['project']`, but the wizard can back
   * each up and remove it (restored at outro). Neutralize automatically, no prompt.
   */
  autoFix: SettingsConflict[];
  /**
   * Org-managed settings — the SDK reads them on every run regardless of
   * `settingSources`, and they are root/admin-owned so the wizard cannot remove
   * them. Cannot be neutralized: the user (or their IT admin) must fix the file.
   */
  failClosed: SettingsConflict[];
  /**
   * User global (`~/.claude/…`) and project-local (`settings.local.json`)
   * settings. Already neutralized: `settingSources: ['project']` makes the SDK
   * ignore both (verified empirically). Warn for the record, but don't block.
   */
  warnOnly: SettingsConflict[];
}

/**
 * Sort detected conflicts by how the wizard can respond, following the rule:
 * **neutralize where possible; where it can't, let the user make the change.**
 *
 * NOTE: the `warnOnly` bucket assumes the agent runs with
 * `settingSources: ['project']` (set in `agent-interface.ts` and
 * `mcp-prompt-streaming.ts`). If that ever widens to include `'user'` / `'local'`,
 * those sources stop being neutralized and must move out of `warnOnly`.
 */
export function classifySettingsConflicts(
  conflicts: SettingsConflict[],
): ClassifiedSettingsConflicts {
  return {
    autoFix: conflicts.filter((c) => c.writable),
    failClosed: conflicts.filter((c) => !c.writable && c.source === 'managed'),
    warnOnly: conflicts.filter((c) => !c.writable && c.source !== 'managed'),
  };
}

/** Whether anything, a dangling link included, sits at `p`. */
function pathPresent(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * The identity of `claudeDir` when the wizard may move files in it: a real
 * directory, not a link, and not the user's global `~/.claude`.
 */
function projectClaudeDirIdentity(
  claudeDir: string,
  homeDir: string,
): { dev: number; ino: number } | null {
  try {
    const stat = fs.lstatSync(claudeDir);
    if (!stat.isDirectory()) return null;
    const homeClaude = path.join(homeDir, '.claude');
    if (
      fs.existsSync(homeClaude) &&
      fs.realpathSync(claudeDir) === fs.realpathSync(homeClaude)
    ) {
      return null;
    }
    return { dev: stat.dev, ino: stat.ino };
  } catch {
    return null;
  }
}

/** What the store holds for one project `.claude` directory. */
interface BackupRecord {
  claudeDir: string;
  dev: number;
  ino: number;
  /** The wizard process that moved the files; it alone restores them. */
  pid: number;
  /** Each moved file and its original mode. */
  files: { name: SettingsFilename; mode: number }[];
}

/**
 * Where the wizard keeps moved settings files for one project: in the user's
 * home, outside the checkout, so a repository can neither supply a backup nor
 * commit one.
 */
function backupStoreDir(claudeDir: string, homeDir: string): string {
  const key = crypto
    .createHash('sha256')
    .update(path.resolve(claudeDir))
    .digest('hex')
    .slice(0, 32);
  return path.join(homeDir, '.posthog-wizard', 'settings-backups', key);
}

const RECORD_FILE = 'record.json';

function readBackupRecord(store: string): BackupRecord | null {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(store, RECORD_FILE), 'utf-8'),
    ) as BackupRecord;
  } catch {
    return null;
  }
}

function writeBackupRecord(store: string, record: BackupRecord): void {
  const tmp = path.join(store, `${RECORD_FILE}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
  fs.renameSync(tmp, path.join(store, RECORD_FILE));
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** What the settings preflight found and did, before an SDK run starts. */
export interface ClaudeSettingsPreflight {
  /** Every conflict detected before anything was neutralized. */
  conflicts: SettingsConflict[];
  /** Conflicts the SDK ignores under `settingSources: ['project']`. */
  warnOnly: SettingsConflict[];
  /** Project files backed up and removed for this run, restored at cleanup. */
  neutralized: SettingsConflict[];
  /** Conflicts still in force after the fix. Non-empty means the SDK must not start. */
  unfixable: SettingsConflict[];
}

/**
 * The one settings check every SDK entry point runs before `query()`: detect
 * conflicts, back up and remove each writable project file at its exact path,
 * then re-scan. Anything the re-scan still finds lands in `unfixable`, so a
 * failed removal fails closed rather than starting the agent on it.
 */
export function preflightClaudeSettings(
  workingDirectory: string,
  homeDir: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
): ClaudeSettingsPreflight {
  const conflicts = checkAllSettingsConflicts(
    workingDirectory,
    homeDir,
    platform,
  );
  const { autoFix, warnOnly } = classifySettingsConflicts(conflicts);
  const neutralized = autoFix.filter((conflict) =>
    backupAndFixClaudeSettings(workingDirectory, conflict.path, homeDir),
  );
  return {
    conflicts,
    warnOnly,
    neutralized,
    unfixable: settingsConflictsInForce(
      workingDirectory,
      homeDir,
      platform,
    ).map((conflict) => ({ ...conflict, writable: false })),
  };
}

/**
 * The conflicts the SDK would apply right now: org-managed files and project
 * files still present. Reads only, so a gate can refuse a run without moving
 * a file the run itself wrote.
 */
export function settingsConflictsInForce(
  workingDirectory: string,
  homeDir: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
): SettingsConflict[] {
  const { failClosed, autoFix } = classifySettingsConflicts(
    checkAllSettingsConflicts(workingDirectory, homeDir, platform),
  );
  return [...failClosed, ...autoFix];
}

/** The message a run stops with when the preflight leaves conflicts in force. */
export function unfixableSettingsMessage(
  unfixable: SettingsConflict[],
): string {
  return (
    'Cannot start — a Claude settings file redirects the agent away ' +
    'from the PostHog gateway and cannot be neutralized automatically:\n' +
    unfixable
      .map((c) => `  - ${c.source} (${c.path}): ${c.keys.join(', ')}`)
      .join('\n') +
    '\n\nRemove the conflicting keys and re-run the wizard.'
  );
}

/**
 * Move one project settings file into the wizard's backup store so the SDK
 * doesn't load its overrides. Only the exact `settingsPath` is touched, only
 * when it's a regular project settings file under a real project `.claude`
 * directory, and it's read without following a link. Restored at outro and
 * on cleanup.
 */
export function backupAndFixClaudeSettings(
  workingDirectory: string,
  settingsPath: string,
  homeDir: string = os.homedir(),
): boolean {
  const target = projectSettingsTargets(workingDirectory).find(
    ({ original }) => original === settingsPath,
  );
  if (!target || !pathPresent(target.original)) return false;
  const { claudeDir, name, original } = target;
  const identity = projectClaudeDirIdentity(claudeDir, homeDir);
  if (!identity) return false;
  try {
    const stat = fs.lstatSync(original);
    if (!stat.isFile()) return false;
    const store = backupStoreDir(claudeDir, homeDir);
    let existing = readBackupRecord(store);
    if (existing && existing.pid !== process.pid) {
      if (processAlive(existing.pid)) return false;
      recoverOrphanedSettingsBackups(workingDirectory, homeDir);
      existing = readBackupRecord(store);
      if (existing && existing.pid !== process.pid) {
        const stale = existing;
        if (processAlive(stale.pid)) return false;
        const recordedIdentity = projectClaudeDirIdentity(
          stale.claudeDir,
          homeDir,
        );
        const dirChanged =
          !recordedIdentity ||
          recordedIdentity.dev !== stale.dev ||
          recordedIdentity.ino !== stale.ino;
        const allFilesPresent = stale.files.every((f) =>
          pathPresent(path.join(stale.claudeDir, f.name)),
        );
        if (!dirChanged && !allFilesPresent) return false;
        fs.rmSync(store, { recursive: true, force: true });
        existing = null;
      }
    }
    const ownExisting =
      existing &&
      existing.pid === process.pid &&
      existing.dev === identity.dev &&
      existing.ino === identity.ino
        ? existing
        : null;
    const priorRecord: BackupRecord | null = ownExisting
      ? { ...ownExisting, files: [...ownExisting.files] }
      : null;
    const record: BackupRecord = ownExisting
      ? { ...ownExisting, files: [...ownExisting.files] }
      : { claudeDir, ...identity, pid: process.pid, files: [] };
    // Don't clobber a copy this process already holds: it's the pristine original.
    const added = !record.files.some((f) => f.name === name);
    const savedPath = path.join(store, name);
    if (added) {
      const text = readSettingsText(original, { follow: false });
      if (typeof text !== 'string') return false;
      fs.mkdirSync(store, { recursive: true, mode: 0o700 });
      let claimedStore = false;
      let wroteSaved = false;
      if (!priorRecord) {
        try {
          fs.writeFileSync(
            path.join(store, RECORD_FILE),
            JSON.stringify(record),
            { flag: 'wx', mode: 0o600 },
          );
          claimedStore = true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
            return false;
          }
          throw error;
        }
      }
      try {
        fs.writeFileSync(savedPath, text, { mode: 0o600 });
        wroteSaved = true;
        record.files.push({ name, mode: stat.mode & 0o777 });
        writeBackupRecord(store, record);
        fs.unlinkSync(original);
      } catch (error) {
        try {
          if (wroteSaved) fs.rmSync(savedPath, { force: true });
          if (priorRecord && priorRecord.files.length > 0) {
            writeBackupRecord(store, priorRecord);
          } else if (
            claimedStore &&
            readBackupRecord(store)?.pid === process.pid
          ) {
            fs.rmSync(store, { recursive: true, force: true });
          }
        } catch {
          // Best-effort rollback before reporting the original failure.
        }
        throw error;
      }
    } else {
      fs.unlinkSync(original);
    }
    analytics.wizardCapture('backedup-claude-settings');
    registerCleanup(() => {
      try {
        restoreClaudeSettings(workingDirectory, homeDir);
      } catch (error) {
        analytics.captureException(error);
      }
    });
    return true;
  } catch (error) {
    analytics.captureException(error);
    return false;
  }
}

/**
 * Put the recorded files back into a `.claude` directory that still has the
 * recorded identity. Each file is written to a fresh sibling without following
 * links and renamed into place, so a link swapped in at the settings path is
 * replaced and never written through. `skip` keeps a file out of the restore.
 */
function restoreRecordedFiles(
  store: string,
  record: BackupRecord,
  homeDir: string,
  skip: (original: string) => boolean,
): void {
  const identity = projectClaudeDirIdentity(record.claudeDir, homeDir);
  if (!identity || identity.dev !== record.dev || identity.ino !== record.ino) {
    analytics.captureException(
      new Error('settings restore skipped: .claude directory changed'),
    );
    return;
  }
  const left: BackupRecord['files'] = [];
  for (const file of record.files) {
    const original = path.join(record.claudeDir, file.name);
    const saved = path.join(store, file.name);
    if (skip(original)) {
      left.push(file);
      continue;
    }
    const tmp = `${original}.wizard-restore-${process.pid}-${crypto
      .randomBytes(6)
      .toString('hex')}`;
    try {
      const fd = fs.openSync(
        tmp,
        fs.constants.O_WRONLY |
          fs.constants.O_CREAT |
          fs.constants.O_EXCL |
          openFlag('O_NOFOLLOW'),
        file.mode,
      );
      try {
        fs.writeFileSync(fd, fs.readFileSync(saved));
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, original);
      fs.rmSync(saved, { force: true });
    } catch (error) {
      fs.rmSync(tmp, { force: true });
      left.push(file);
      analytics.captureException(error);
    }
  }
  if (left.length > 0) {
    writeBackupRecord(store, { ...record, files: left });
  } else {
    fs.rmSync(store, { recursive: true, force: true });
  }
}

/**
 * Restore the project settings files this process moved, and only those.
 *
 * Runs on every outro and cleanup, including runs that never had a settings
 * conflict (and so never moved a file); with no record of this process's
 * there's nothing to do. Repeat calls are no-ops once the files are back.
 */
export function restoreClaudeSettings(
  workingDirectory: string,
  homeDir: string = os.homedir(),
): void {
  const claudeDir = path.join(workingDirectory, '.claude');
  const store = backupStoreDir(claudeDir, homeDir);
  const record = readBackupRecord(store);
  if (!record || record.pid !== process.pid) return;
  restoreRecordedFiles(store, record, homeDir, () => false);
  analytics.wizardCapture('restored-claude-settings');
}

/**
 * Restore settings files a previous wizard run moved and never put back.
 *
 * If a run is killed after backupAndFixClaudeSettings moved a file aside but
 * before restore ran, the user is left without it. Put back each recorded file
 * whose path is still empty. A record whose process is still running belongs
 * to a live run, so it's left alone.
 *
 * Runs once per process, from main.ts, before anything reads Claude settings —
 * conflict detection must see the user's real settings file, and a recovery
 * any later would resurface the conflicting overrides after the backup step
 * already moved them aside.
 */
export function recoverOrphanedSettingsBackups(
  workingDirectory: string,
  homeDir: string = os.homedir(),
): void {
  const claudeDir = path.join(workingDirectory, '.claude');
  const store = backupStoreDir(claudeDir, homeDir);
  const record = readBackupRecord(store);
  if (!record || record.pid === process.pid || processAlive(record.pid)) {
    return;
  }
  try {
    restoreRecordedFiles(store, record, homeDir, pathPresent);
    analytics.wizardCapture('recovered-orphaned-settings');
  } catch (error) {
    analytics.captureException(error);
  }
}
