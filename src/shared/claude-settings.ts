/**
 * Claude Code settings handling: conflict detection, backup/restore, and
 * orphan recovery.
 *
 * Lives apart from agent-interface so main.ts can run orphan recovery at
 * process start without dragging in the agent stack (wizard-tools, yara
 * hooks, the SDK loader).
 */

import path from 'path';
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
/** Suffix for the wizard's pristine-copy backup of a settings file. */
const BACKUP_SUFFIX = '.wizard-backup';

/**
 * The candidate settings files under `<workingDirectory>/.claude` and their
 * backup paths. Centralizes the file-name list + backup suffix that backup,
 * restore, and orphan-recovery all walk.
 */
function settingsBackupTargets(
  workingDirectory: string,
): { claudeDir: string; original: string; backup: string }[] {
  const claudeDir = path.join(workingDirectory, '.claude');
  return SETTINGS_FILENAMES.map((name) => {
    const original = path.join(claudeDir, name);
    return { claudeDir, original, backup: original + BACKUP_SUFFIX };
  });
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

/**
 * Check a single settings file for blocking env keys and top-level settings keys.
 * Returns matched key names, or an empty array if none found.
 */
function checkSettingsFile(filePath: string): string[] {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    const matched: string[] = [];

    // Check env block for blocking env keys (exact names + provider-variant
    // patterns like ANTHROPIC_*_BASE_URL / CLAUDE_CODE_SKIP_*_AUTH).
    const envBlock = parsed?.env;
    if (envBlock && typeof envBlock === 'object') {
      matched.push(...BLOCKING_ENV_KEYS.filter((key) => key in envBlock));
      matched.push(
        ...Object.keys(envBlock).filter((key) =>
          BLOCKED_AGENT_ENV_PATTERNS.some((pattern) => pattern.test(key)),
        ),
      );
    }

    // Check top-level settings keys
    matched.push(
      ...BLOCKING_SETTINGS_KEYS.filter(
        (key) => key in parsed && parsed[key] !== '' && parsed[key] != null,
      ),
    );

    // A key can match both the exact list and a pattern — dedupe.
    return [...new Set(matched)];
  } catch {
    // File doesn't exist or isn't valid JSON — skip
    return [];
  }
}

/**
 * Org-managed (IT/MDM-deployed) settings path, per platform. Readable by all
 * users, writable only by root/admin. Claude Code always reads this file
 * regardless of `settingSources`, so an `apiKeyHelper` / `env` override here
 * redirects the agent off the gateway and the wizard cannot remove it — it
 * must fail closed. Checking only the macOS path (the prior behavior) let a
 * Linux/Windows managed override slip past the fail-closed gate undetected.
 */
export function managedSettingsPath(
  platform: NodeJS.Platform = process.platform,
): string {
  switch (platform) {
    case 'darwin':
      return '/Library/Application Support/ClaudeCode/managed-settings.json';
    case 'win32':
      return path.join(
        process.env.ProgramData || 'C:\\ProgramData',
        'ClaudeCode',
        'managed-settings.json',
      );
    default:
      // Linux and other POSIX platforms.
      return '/etc/claude-code/managed-settings.json';
  }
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
      paths: [managedSettingsPath(platform)],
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
    for (const filePath of paths) {
      const keys = checkSettingsFile(filePath);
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

/** Whether `p` is a regular file itself, not a link or anything else. */
function isRegularFile(p: string): boolean {
  try {
    return fs.lstatSync(p).isFile();
  } catch {
    return false;
  }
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
 * Whether the wizard may move files in `claudeDir`: a real directory inside
 * the project, not a link, and not the user's global `~/.claude`.
 */
function isProjectClaudeDir(claudeDir: string, homeDir: string): boolean {
  try {
    if (!fs.lstatSync(claudeDir).isDirectory()) return false;
    const homeClaude = path.join(homeDir, '.claude');
    return (
      !fs.existsSync(homeClaude) ||
      fs.realpathSync(claudeDir) !== fs.realpathSync(homeClaude)
    );
  } catch {
    return false;
  }
}

/**
 * Ensure `.claude/.gitignore` excludes `*.wizard-backup` so a backup left
 * orphaned by an interrupted run can't get committed to git — settings files
 * commonly hold `apiKeyHelper` or `ANTHROPIC_API_KEY`, which we don't want
 * leaking into a repo.
 */
function ensureBackupGitignored(claudeDir: string): void {
  const gitignorePath = path.join(claudeDir, '.gitignore');
  const entry = `*${BACKUP_SUFFIX}`;
  try {
    // Never write through a link the repo planted at .gitignore.
    if (pathPresent(gitignorePath) && !isRegularFile(gitignorePath)) return;
    const existing = fs.existsSync(gitignorePath)
      ? fs.readFileSync(gitignorePath, 'utf-8')
      : '';
    const lines = existing.split('\n').map((l) => l.trim());
    if (lines.includes(entry)) return;
    const sep = existing && !existing.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(gitignorePath, `${existing}${sep}${entry}\n`);
  } catch (error) {
    analytics.captureException(error);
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
    unfixable: settingsConflictsInForce(workingDirectory, homeDir, platform),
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
 * Move one project settings file to its .wizard-backup so the SDK doesn't load
 * its overrides. Only the exact `settingsPath` is touched, only when it's a
 * regular project settings file under a real project `.claude` directory, and
 * nothing is written through a link. Restored at outro and on cleanup.
 */
export function backupAndFixClaudeSettings(
  workingDirectory: string,
  settingsPath: string,
  homeDir: string = os.homedir(),
): boolean {
  const target = settingsBackupTargets(workingDirectory).find(
    ({ original }) => original === settingsPath,
  );
  if (!target || !isRegularFile(target.original)) return false;
  const { claudeDir, original, backup } = target;
  if (!isProjectClaudeDir(claudeDir, homeDir)) return false;
  try {
    // Don't clobber a backup an earlier call already wrote — it holds the
    // pristine original. recoverOrphanedSettingsBackups resolves cross-run
    // orphans at process start, so a backup still present at this point
    // is from the current process and the current file is the modified one.
    if (pathPresent(backup)) {
      if (!isRegularFile(backup)) return false;
      fs.unlinkSync(original);
    } else {
      // A rename keeps the file's mode and replaces the entry, never a link target.
      fs.renameSync(original, backup);
    }
    ensureBackupGitignored(claudeDir);
    analytics.wizardCapture('backedup-claude-settings');
    registerCleanup(() => {
      try {
        restoreClaudeSettings(workingDirectory);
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
 * Restore every project settings file from its .wizard-backup and remove the backup.
 *
 * Runs on every outro and cleanup, including runs that never had a settings
 * conflict (and so never wrote a backup). A missing backup is the normal,
 * expected state for those runs, so skip it silently. The backup is renamed
 * into place, which replaces whatever sits at the settings path without
 * following it, and leaves nothing behind for a repeat call.
 */
export function restoreClaudeSettings(workingDirectory: string): void {
  for (const { original, backup } of settingsBackupTargets(workingDirectory)) {
    if (!isRegularFile(backup)) continue;
    try {
      fs.renameSync(backup, original);
      analytics.wizardCapture('restored-claude-settings');
    } catch (error) {
      analytics.captureException(error);
    }
  }
}

/**
 * Restore an orphaned settings backup left by a previous interrupted run.
 *
 * If a run is killed after backupAndFixClaudeSettings moved the original
 * aside but before restore ran, the user is left with no settings.json and a
 * stray .wizard-backup. The next run's conflict check then sees no file and
 * skips restore, so the user's settings stay silently gone. Detect that exact
 * state (a regular backup file, nothing at the original path) and rename it
 * back. A backup that isn't a regular file came with the repo, not from the
 * wizard, so both paths are left alone.
 *
 * Runs once per process, from main.ts, before anything reads Claude settings —
 * conflict detection must see the user's real settings file, and a recovery
 * any later would resurface the conflicting overrides after the backup step
 * already moved them aside.
 */
export function recoverOrphanedSettingsBackups(workingDirectory: string): void {
  for (const { original, backup } of settingsBackupTargets(workingDirectory)) {
    if (!isRegularFile(backup) || pathPresent(original)) continue;
    try {
      fs.renameSync(backup, original);
      analytics.wizardCapture('recovered-orphaned-settings');
    } catch (error) {
      analytics.captureException(error);
    }
  }
}
