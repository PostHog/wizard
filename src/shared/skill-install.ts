// Download a context-mill skill into a project, and recognise the agent's own skill-install command.

import path from 'path';
import fs from 'fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { unzipSync } from 'fflate';
import { logToFile } from '@utils/debug';
import { analytics } from '@utils/analytics';
import { fetchWithRetry, type RetryOpts } from '@shared/fetch-retry';
import { PLAIN_NAME } from '@shared/skill-composition';
import { fetchSkillMenu, type SkillEntry } from '@shared/skill-menu';

/** Opens a file for writing and refuses a link at its last component, where the platform can. */
const WRITE_NO_FOLLOW =
  fs.constants.O_WRONLY | fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW ?? 0);

/** `target` under `boundary` (which may itself be a link), refused when it leaves it or passes through a link. */
function plainTarget(
  boundary: string,
  target: string,
  last: 'file' | 'folder',
): string {
  const base = path.resolve(boundary);
  const resolved = path.resolve(base, target);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new Error(`path escapes destination: ${target}`);
  }
  const parts = path.relative(base, resolved).split(path.sep).filter(Boolean);
  let current = base;
  parts.forEach((part, index) => {
    current = path.join(current, part);
    const found = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!found) return;
    const isLeafFile = index === parts.length - 1 && last === 'file';
    const plain = isLeafFile ? found.isFile() : found.isDirectory();
    if (!plain) {
      throw new Error(`path passes through a link: ${target}`);
    }
    if (isLeafFile && found.nlink > 1) {
      throw new Error(`path is a hard link: ${target}`);
    }
  });
  return resolved;
}

function writeFileNoFollow(target: string, data: Uint8Array | string): void {
  const fd = fs.openSync(target, WRITE_NO_FOLLOW, 0o666);
  try {
    // Truncate only after the open file proves plain, so a hard link raced in after validation keeps its bytes.
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1) {
      throw new Error(`path is a hard link: ${target}`);
    }
    fs.ftruncateSync(fd, 0);
    fs.writeFileSync(fd, data);
  } finally {
    fs.closeSync(fd);
  }
}

/** Extract a zip buffer, refusing entries that escape destDir (zip-slip) or pass through a link. */
function extractZipArchive(zip: Uint8Array, destDir: string): number {
  const root = path.resolve(destDir);
  const rootStat = fs.lstatSync(root, { throwIfNoEntry: false });
  if (rootStat && !rootStat.isDirectory()) {
    throw new Error(`destination is not a plain folder: ${destDir}`);
  }
  // Pre-validate every entry before writing anything so a late failure leaves no unscanned files behind.
  const markerTarget = path.resolve(root, WIZARD_MARKER);
  const entries = Object.entries(unzipSync(zip)).map(([entryPath, data]) => {
    const isDir = entryPath.endsWith('/');
    const target = path.resolve(root, entryPath);
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw new Error(`zip entry escapes destination: ${entryPath}`);
    }
    if (!isDir && target === root) {
      throw new Error(`zip entry overwrites destination: ${entryPath}`);
    }
    if (target === markerTarget || target.startsWith(markerTarget + path.sep)) {
      throw new Error(`zip entry conflicts with wizard marker: ${entryPath}`);
    }
    plainTarget(root, target, isDir ? 'folder' : 'file');
    return { isDir, target, data };
  });
  const fileTargets = new Set(
    entries.filter((e) => !e.isDir).map((e) => e.target.toLowerCase()),
  );
  for (const e of entries) {
    let p = e.isDir ? e.target : path.dirname(e.target);
    while (p !== root) {
      if (fileTargets.has(p.toLowerCase())) {
        throw new Error(`zip entry conflicts with a file entry: ${p}`);
      }
      p = path.dirname(p);
    }
  }
  let written = 0;
  for (const { isDir, target, data } of entries) {
    if (isDir) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    writeFileNoFollow(target, data);
    written++;
  }
  return written;
}

/** Download a URL to a buffer, retrying transient failures with backoff. */
async function downloadWithRetry(
  url: string,
  opts: RetryOpts = {},
): Promise<Uint8Array> {
  const resp = await fetchWithRetry(url, opts);
  return new Uint8Array(await resp.arrayBuffer());
}

/** Error codes Windows gives a rename while another process (antivirus, the search indexer) holds a file. */
const LOCKED_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
/** Waits between rename attempts, as graceful-fs does on Windows. */
const MOVE_BACKOFF_MS = [100, 200, 400, 800, 1600];

function errnoCode(err: unknown): string | undefined {
  const code = (err as NodeJS.ErrnoException)?.code;
  return typeof code === 'string' && /^E[A-Z0-9_]+$/.test(code)
    ? code
    : undefined;
}

function isLocked(err: unknown): boolean {
  return LOCKED_CODES.has(errnoCode(err) ?? '');
}

function checkDirectory(
  dir: string,
  checkParent: () => void,
  expected = fs.lstatSync(dir, { bigint: true }),
): () => void {
  return () => {
    checkParent();
    const current = fs.lstatSync(dir, { bigint: true, throwIfNoEntry: false });
    if (
      !current?.isDirectory() ||
      current.dev !== expected.dev ||
      current.ino !== expected.ino
    ) {
      throw new Error(`directory changed during skill install: ${dir}`);
    }
  };
}

function removeWorkingDir(dir: string, check: () => void): void {
  try {
    check();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch (err) {
    logToFile(`downloadSkill: could not remove ${dir}: ${String(err)}`);
  }
}

/** Rename to an absent folder, checking both paths again after each wait. */
async function renameWithRetry(
  from: string,
  to: string,
  checkSource: () => void,
  sleepImpl: (ms: number) => Promise<unknown> = sleep,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    checkSource();
    assertAbsent(to);
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      if (!isLocked(err) || attempt === MOVE_BACKOFF_MS.length) throw err;
      await sleepImpl(MOVE_BACKOFF_MS[attempt]);
    }
  }
}

function assertAbsent(dir: string): void {
  if (fs.lstatSync(dir, { throwIfNoEntry: false })) {
    throw new Error(`EEXIST: destination already exists: ${dir}`);
  }
}

/** Publish a staged skill, copying into fresh staging when its rename stays locked. */
async function moveDir(
  from: string,
  to: string,
  checkParent: () => void,
  sleepImpl: (ms: number) => Promise<unknown> = sleep,
): Promise<void> {
  const checkSource = checkDirectory(from, checkParent);
  try {
    await renameWithRetry(from, to, checkSource, sleepImpl);
    return;
  } catch (err) {
    // Windows refuses to replace an existing directory during rename.
    if (process.platform !== 'win32' || !isLocked(err)) throw err;
    logToFile(`moveDir: rename stays locked, copying instead: ${String(err)}`);
  }
  checkSource();
  assertAbsent(to);
  const copyDir = fs.mkdtempSync(`${from}.copy-`);
  const checkCopy = checkDirectory(copyDir, checkParent);
  try {
    for (const name of fs.readdirSync(from)) {
      fs.cpSync(path.join(from, name), path.join(copyDir, name), {
        recursive: true,
        errorOnExist: true,
        force: false,
      });
    }
    await renameWithRetry(copyDir, to, checkCopy, sleepImpl);
  } catch (err) {
    removeWorkingDir(copyDir, checkCopy);
    throw err;
  }
  removeWorkingDir(from, checkSource);
}

/** The file the wizard drops in every skill folder it installs. */
export const WIZARD_MARKER = '.posthog-wizard';

/** Scans an extracted skill directory; a returned reason means it is poisoned. Injected because @shared cannot import @agent. */
export type SkillScanner = (skillDir: string) => Promise<string | null>;

/** How to place a skill and what scans it — `scan` is stated by every caller so none inherits a silent default. */
export interface SkillInstallOptions {
  /** Base directory override, e.g. `.posthog/skills`. Default `.claude/skills`. */
  skillsRoot?: string;
  /** True when the caller owns `skillsRoot` and may replace an existing folder lacking `WIZARD_MARKER`. */
  ownsSkillsRoot?: boolean;
  /** True when the caller tears down the whole install root and recovery is temporary. */
  disposable?: boolean;
  scan: SkillScanner;
}

/** Resolve the parent independently of the live skill so a conflict cannot block staging cleanup. */
function resolveSkillParent(
  absInstallDir: string,
  skillsRoot: string | undefined,
): string {
  if (skillsRoot !== undefined) {
    if (path.isAbsolute(skillsRoot)) {
      throw new Error(`path escapes destination: ${skillsRoot}`);
    }
    return plainTarget(absInstallDir, skillsRoot, 'folder');
  }
  const realRoot = fs.realpathSync(absInstallDir);
  const claudeDir = path.join(absInstallDir, '.claude');
  const skillsDir = path.join(claudeDir, 'skills');
  for (const dir of [claudeDir, skillsDir]) {
    const st = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!st) break;
    const real = fs.realpathSync(dir);
    if (!real.startsWith(realRoot + path.sep)) {
      throw new Error(`path escapes destination: ${dir}`);
    }
    if (!fs.statSync(real).isDirectory()) {
      throw new Error(`path passes through a link: ${dir}`);
    }
  }
  return skillsDir;
}

function assertReplaceableSkillDir(
  skillDir: string,
  ownsSkillsRoot: boolean,
): void {
  const existing = fs.lstatSync(skillDir, { throwIfNoEntry: false });
  if (!existing) return;
  const markerPath = path.join(skillDir, WIZARD_MARKER);
  const marker = fs.lstatSync(markerPath, { throwIfNoEntry: false });
  if (marker) {
    plainTarget(skillDir, WIZARD_MARKER, 'file');
    return;
  }
  if (!ownsSkillsRoot) {
    throw new Error(
      `${skillDir} already exists and was not installed by the wizard`,
    );
  }
}

/**
 * Download and extract a skill.
 * By default installs to `<installDir>/.claude/skills/<id>/`.
 */
export async function downloadSkill(
  skillEntry: SkillEntry,
  installDir: string,
  {
    skillsRoot,
    ownsSkillsRoot = false,
    disposable = false,
    scan,
  }: SkillInstallOptions,
): Promise<{ success: boolean; error?: string }> {
  // The id comes from the menu and names the folder written to, so it is one plain name.
  if (!PLAIN_NAME.test(skillEntry.id)) {
    const error = `unusable skill id: ${skillEntry.id}`;
    logToFile(`downloadSkill: ${error}`);
    analytics.wizardCapture('skill install failed', {
      skill_id: skillEntry.id.slice(0, 200),
      step: 'download',
      platform: process.platform,
      error,
    });
    return { success: false, error };
  }
  const absInstallDir = path.resolve(installDir);
  let parentDir: string;
  const validateDestination = (parent: string) => {
    const destination = plainTarget(parent, skillEntry.id, 'folder');
    assertReplaceableSkillDir(destination, ownsSkillsRoot);
  };
  try {
    parentDir = resolveSkillParent(absInstallDir, skillsRoot);
    validateDestination(parentDir);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    logToFile(`downloadSkill: refusing unsafe path: ${error}`);
    analytics.wizardCapture('skill install failed', {
      skill_id: skillEntry.id,
      step: 'download',
      platform: process.platform,
      error: error.slice(0, 500),
    });
    return { success: false, error };
  }
  const skillDir = path.join(parentDir, skillEntry.id);
  let step: 'download' | 'extract' | 'scan' = 'download';
  let cleanStaging: (() => void) | undefined;
  let closeWorkspace: (() => void) | undefined;
  let rollbackCodes:
    | { swap_error_code?: string; rollback_error_code?: string }
    | undefined;

  try {
    const data = await downloadWithRetry(skillEntry.downloadUrl);
    step = 'extract';
    resolveSkillParent(absInstallDir, skillsRoot);
    validateDestination(parentDir);
    fs.mkdirSync(parentDir, { recursive: true });
    const realParent = fs.realpathSync(parentDir);
    const checkParent = checkDirectory(realParent, () => {
      resolveSkillParent(absInstallDir, skillsRoot);
      if (fs.realpathSync(parentDir) !== realParent) {
        throw new Error(`directory changed during skill install: ${parentDir}`);
      }
    });
    // The run sweep sees the unmarked workspace rather than its staging and backup folders.
    const workspace = fs.mkdtempSync(
      path.join(parentDir, `.${skillEntry.id}.tmp-`),
    );
    const checkWorkspace = checkDirectory(workspace, checkParent);
    closeWorkspace = () => {
      try {
        checkWorkspace();
        fs.rmdirSync(workspace);
      } catch {
        // A recovery backup or locked staging files can still be here.
      }
    };
    const stagingDir = path.join(workspace, 'staged');
    fs.mkdirSync(stagingDir, { mode: 0o700 });
    const checkStaging = checkDirectory(stagingDir, checkWorkspace);
    cleanStaging = () => removeWorkingDir(stagingDir, checkStaging);
    const fileCount = extractZipArchive(data, stagingDir);
    writeFileNoFollow(plainTarget(stagingDir, WIZARD_MARKER, 'file'), '');

    // Same scan the Bash-install hook runs — TS-path installs (linear
    // pre-install, MCP/pi install_skill, orchestrator cache + reference)
    // must not skip it.
    //
    // The scan is its own step: it runs the YARA-X WASM engine, and an engine
    // that fails to load throws from here. Left as `extract` that lands on the
    // event as an unzip failure, which the pure-JS unzip cannot produce.
    step = 'scan';
    const poisonReason = await scan(stagingDir);
    if (poisonReason) {
      logToFile(`downloadSkill: ${poisonReason}`);
      analytics.wizardCapture('skill install failed', {
        skill_id: skillEntry.id,
        step: 'scan',
        platform: process.platform,
        error: poisonReason.slice(0, 500),
      });
      return { success: false, error: poisonReason };
    }

    checkStaging();
    validateDestination(parentDir);
    const installed = fs.lstatSync(skillDir, {
      bigint: true,
      throwIfNoEntry: false,
    });
    if (installed) {
      const backupDir = path.join(workspace, 'backup');
      const checkInstalled = checkDirectory(
        skillDir,
        checkWorkspace,
        installed,
      );
      const checkBackup = checkDirectory(backupDir, checkWorkspace, installed);
      await renameWithRetry(skillDir, backupDir, () => {
        checkInstalled();
        assertReplaceableSkillDir(skillDir, ownsSkillsRoot);
      });
      try {
        checkStaging();
        await moveDir(stagingDir, skillDir, checkWorkspace);
      } catch (swapErr) {
        try {
          await renameWithRetry(backupDir, skillDir, checkBackup);
        } catch (restoreErr) {
          rollbackCodes = {
            swap_error_code: errnoCode(swapErr),
            rollback_error_code: errnoCode(restoreErr),
          };
          logToFile(
            `downloadSkill: publishing failed: ${String(
              swapErr,
            )}; restoring failed: ${String(restoreErr)}`,
          );
          if (disposable) {
            throw new Error(
              'Could not publish the skill or restore the previous cache entry.',
            );
          }
          const recoveryPath = path.join(
            realParent,
            path.relative(parentDir, backupDir),
          );
          logToFile(`downloadSkill: backup location: ${recoveryPath}`);
          throw new Error(
            'Could not publish the skill or restore the previous install. See the Wizard log for the backup location.',
          );
        }
        throw swapErr;
      }
      cleanStaging = undefined;
      removeWorkingDir(backupDir, checkBackup);
    } else {
      await moveDir(stagingDir, skillDir, checkWorkspace);
      cleanStaging = undefined;
    }

    logToFile(
      `downloadSkill: installed ${skillEntry.id} from ${skillEntry.downloadUrl} (${fileCount} files)`,
    );
    // The installed variant is a skill program's identity dimension in analytics.
    analytics.wizardCapture('skill installed', {
      skill_id: skillEntry.id,
      platform: process.platform,
    });
    return { success: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    logToFile(`downloadSkill: error: ${error}`);
    // A skill-less run still reports success — keep the failure visible.
    analytics.wizardCapture('skill install failed', {
      skill_id: skillEntry.id,
      step,
      platform: process.platform,
      error: error.slice(0, 500),
      ...rollbackCodes,
    });
    return { success: false, error };
  } finally {
    cleanStaging?.();
    closeWorkspace?.();
  }
}

const claudeSkillsDir = (installDir: string): string =>
  path.join(installDir, '.claude', 'skills');

/**
 * Every entry in `<installDir>/.claude/skills`, or null when the folder can't
 * be read or a symlinked `.claude` or `skills` leads out of installDir.
 */
export function listSkillFolders(installDir: string): Set<string> | null {
  const dir = claudeSkillsDir(installDir);
  try {
    if (!fs.existsSync(dir)) return new Set();
    const root = fs.realpathSync(installDir);
    if (!fs.realpathSync(dir).startsWith(root + path.sep)) {
      logToFile(`listSkillFolders: ${dir} resolves outside ${installDir}`);
      return null;
    }
    return new Set(fs.readdirSync(dir));
  } catch (err) {
    logToFile(`listSkillFolders: could not read ${dir}: ${String(err)}`);
    return null;
  }
}

/**
 * Delete the wizard-marked skill folders that `before` didn't have, then the
 * skills folder if that left it empty. Anything that was there before the run
 * stays, as do symlinks and unmarked folders. Best-effort: a folder that won't
 * delete is logged and left, and a listing that is null, before or now,
 * deletes nothing.
 */
export function removeRunSkills(
  installDir: string,
  before: ReadonlySet<string> | null,
): string[] {
  const dir = claudeSkillsDir(installDir);
  const removed: string[] = [];
  const now = before && listSkillFolders(installDir);
  if (!before || !now) return removed;
  for (const id of now) {
    if (before.has(id)) continue;
    const skillDir = path.join(dir, id);
    try {
      if (!fs.lstatSync(skillDir).isDirectory()) continue;
      if (!fs.existsSync(path.join(skillDir, WIZARD_MARKER))) continue;
      fs.rmSync(skillDir, { recursive: true, force: true });
      removed.push(id);
    } catch (err) {
      logToFile(`removeRunSkills: could not remove ${id}: ${String(err)}`);
    }
  }
  try {
    // rmdir removes only an empty folder, so it can never take contents with it.
    if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
      fs.rmdirSync(dir);
    }
  } catch {
    // Best-effort: an empty skills folder is harmless.
  }
  if (removed.length > 0) {
    logToFile(`removeRunSkills: removed ${removed.join(', ')}`);
  }
  return removed;
}

/**
 * Structured result for installSkillById.
 * - `ok`: the skill was fetched and extracted; `path` is where it lives
 *   relative to installDir.
 * - `menu-fetch-failed`: couldn't fetch or parse the skill menu.
 * - `skill-not-found`: the menu didn't contain a skill with this id.
 * - `download-failed`: found the skill but download/extract failed;
 *   `message` has the underlying error.
 */
export type InstallSkillResult =
  | { kind: 'ok'; path: string }
  | { kind: 'menu-fetch-failed' }
  | { kind: 'skill-not-found'; skillId: string }
  | { kind: 'download-failed'; message: string };

/**
 * High-level "install a skill by ID" helper. Fetches the skill menu,
 * finds the skill, downloads and extracts it. Programs should use this
 * instead of composing fetchSkillMenu + downloadSkill themselves.
 */
export async function installSkillById(
  skillId: string,
  installDir: string,
  skillsBaseUrl: string,
  options: SkillInstallOptions,
): Promise<InstallSkillResult> {
  const menu = await fetchSkillMenu(skillsBaseUrl);
  if (!menu) return { kind: 'menu-fetch-failed' };

  const skill = Object.values(menu.categories)
    .flat()
    .find((s) => s.id === skillId);
  if (!skill) return { kind: 'skill-not-found', skillId };

  const result = await downloadSkill(skill, installDir, options);
  if (!result.success) {
    return { kind: 'download-failed', message: result.error ?? 'unknown' };
  }

  const relPath = options.skillsRoot
    ? `${options.skillsRoot}/${skillId}`
    : `.claude/skills/${skillId}`;
  return { kind: 'ok', path: relPath };
}

/**
 * Check if command is a PostHog skill installation from MCP.
 * We control the MCP server, so we only need to verify:
 * 1. It installs to .claude/skills/
 * 2. It downloads from a context-mill release origin (GitHub Releases or the
 *    AWS mirror) or localhost (dev)
 *
 * Extracted to its own module to avoid a circular dependency
 * between agent-interface.ts and yara-hooks.ts.
 */
export function isSkillInstallCommand(command: string): boolean {
  if (!command.startsWith('mkdir -p .claude/skills/')) return false;

  const urlMatch = command.match(/curl -sL ['"]([^'"]+)['"]/);
  if (!urlMatch) return false;

  // Literal prefixes rather than the constants in `@shared/constants`: an
  // allow-list is easier to audit when it reads as the URLs themselves.
  const url = urlMatch[1];
  return (
    url.startsWith('https://github.com/PostHog/context-mill/releases/') ||
    url.startsWith('https://context-mill.posthog.com/') ||
    /^http:\/\/localhost:\d+\//.test(url)
  );
}

// ---------------------------------------------------------------------------
// Test-only exports
// ---------------------------------------------------------------------------

export const __test = {
  extractZipArchive,
  downloadWithRetry,
  moveDir,
};
