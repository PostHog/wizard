// Download a context-mill skill into a project, and recognise the agent's own skill-install command.

import path from 'path';
import fs from 'fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { unzipBounded } from './bounded-unzip';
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
  const entries = Object.entries(unzipBounded(zip)).map(([entryPath, data]) => {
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

function isLocked(err: unknown): boolean {
  return LOCKED_CODES.has((err as NodeJS.ErrnoException)?.code ?? '');
}

/** Rename a folder, retrying while it is locked, and throw the last error when the lock stays. */
async function renameWithRetry(
  from: string,
  to: string,
  sleepImpl: (ms: number) => Promise<unknown> = sleep,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      if (!isLocked(err) || attempt === MOVE_BACKOFF_MS.length) throw err;
      await sleepImpl(MOVE_BACKOFF_MS[attempt]);
    }
  }
}

/** Move a folder to an absent `to`, retrying a locked rename and then copying when the lock stays. */
async function moveDir(
  from: string,
  to: string,
  sleepImpl: (ms: number) => Promise<unknown> = sleep,
): Promise<void> {
  try {
    await renameWithRetry(from, to, sleepImpl);
    return;
  } catch (err) {
    if (!isLocked(err)) throw err;
    logToFile(`moveDir: rename stays locked, copying instead: ${String(err)}`);
  }
  // A non-recursive mkdir refuses anything already at `to`, a link included.
  fs.mkdirSync(to);
  try {
    for (const name of fs.readdirSync(from)) {
      fs.cpSync(path.join(from, name), path.join(to, name), {
        recursive: true,
        errorOnExist: true,
        force: false,
      });
    }
  } catch (err) {
    fs.rmSync(to, { recursive: true, force: true, maxRetries: 3 });
    throw err;
  }
  try {
    fs.rmSync(from, { recursive: true, force: true, maxRetries: 3 });
  } catch (err) {
    logToFile(`moveDir: could not remove ${from}: ${String(err)}`);
  }
}

/** The file the wizard drops in every skill folder it installs. */
export const WIZARD_MARKER = '.posthog-wizard';

/** Each skill folder this process installed, with the URL it came from. */
const installedThisRun = new Map<string, string>();

/** Scans an extracted skill directory; a returned reason means it is poisoned. Injected because @shared cannot import @agent. */
export type SkillScanner = (skillDir: string) => Promise<string | null>;

/** How to place a skill and what scans it — `scan` is stated by every caller so none inherits a silent default. */
export interface SkillInstallOptions {
  /** Base directory override, e.g. `.posthog/skills`. Default `.claude/skills`. */
  skillsRoot?: string;
  /** True when the caller owns `skillsRoot` and may replace an existing folder lacking `WIZARD_MARKER`. */
  ownsSkillsRoot?: boolean;
  scan: SkillScanner;
}

/**
 * Resolve the target skill folder inside `absInstallDir`.
 * - Custom `skillsRoot`: refuses any link from `absInstallDir` down.
 * - Default `.claude/skills`: allows `.claude` or `.claude/skills` links whose
 *   canonical target stays strictly inside `absInstallDir` (matching `listSkillFolders`),
 *   and still refuses a symlinked `<id>` folder.
 */
function resolveSkillTarget(
  absInstallDir: string,
  skillsRoot: string | undefined,
  skillId: string,
): { boundary: string; parentDir: string; skillDir: string } {
  if (skillsRoot !== undefined) {
    if (path.isAbsolute(skillsRoot)) {
      throw new Error(`path escapes destination: ${skillsRoot}`);
    }
    const skillDir = path.resolve(absInstallDir, skillsRoot, skillId);
    plainTarget(absInstallDir, skillDir, 'folder');
    return {
      boundary: absInstallDir,
      parentDir: path.dirname(skillDir),
      skillDir,
    };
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
  const skillDir = path.join(skillsDir, skillId);
  plainTarget(skillsDir, skillDir, 'folder');
  return { boundary: skillsDir, parentDir: skillsDir, skillDir };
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
  { skillsRoot, ownsSkillsRoot = false, scan }: SkillInstallOptions,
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
  let target: { boundary: string; parentDir: string; skillDir: string };
  try {
    target = resolveSkillTarget(absInstallDir, skillsRoot, skillEntry.id);
    assertReplaceableSkillDir(target.skillDir, ownsSkillsRoot);
  } catch (err: any) {
    logToFile(`downloadSkill: refusing unsafe path: ${err.message}`);
    analytics.wizardCapture('skill install failed', {
      skill_id: skillEntry.id,
      step: 'download',
      platform: process.platform,
      error: String(err.message).slice(0, 500),
    });
    return { success: false, error: err.message };
  }
  const { boundary, parentDir, skillDir } = target;
  let step: 'download' | 'extract' | 'scan' = 'download';
  let stagingDir: string | undefined;

  try {
    const data = await downloadWithRetry(skillEntry.downloadUrl);
    step = 'extract';
    resolveSkillTarget(absInstallDir, skillsRoot, skillEntry.id);
    assertReplaceableSkillDir(skillDir, ownsSkillsRoot);
    fs.mkdirSync(parentDir, { recursive: true });
    // Stage into a fresh sibling dir so failed extracts or scans never leave unscanned files in skillDir.
    stagingDir = fs.mkdtempSync(path.join(parentDir, `.${skillEntry.id}.tmp-`));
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
      fs.rmSync(stagingDir, { recursive: true, force: true });
      stagingDir = undefined;
      logToFile(`downloadSkill: ${poisonReason}`);
      analytics.wizardCapture('skill install failed', {
        skill_id: skillEntry.id,
        step: 'scan',
        platform: process.platform,
        error: poisonReason.slice(0, 500),
      });
      return { success: false, error: poisonReason };
    }

    plainTarget(boundary, skillDir, 'folder');
    assertReplaceableSkillDir(skillDir, ownsSkillsRoot);
    if (fs.lstatSync(skillDir, { throwIfNoEntry: false })) {
      const backupDir = path.join(
        parentDir,
        `.${skillEntry.id}.bak-${process.pid}-${Date.now()}`,
      );
      // Never copy the installed folder: deleting a locked one would leave a partial skill.
      try {
        await renameWithRetry(skillDir, backupDir);
      } catch (err) {
        const sameSkill =
          installedThisRun.get(skillDir) === skillEntry.downloadUrl;
        if (!isLocked(err) || !sameSkill) throw err;
        // A later task installs the skill an earlier one did, and Windows refuses to move a folder while a file in it is open. This run's scanned copy stays.
        logToFile(`downloadSkill: ${skillDir} stays locked, keeping it`);
        try {
          fs.rmSync(stagingDir, { recursive: true, force: true });
        } catch {
          // The skill is in place; a locked staging folder only leaves a hidden folder.
        }
        return { success: true };
      }
      try {
        await moveDir(stagingDir, skillDir);
        stagingDir = undefined;
      } catch (swapErr) {
        try {
          await renameWithRetry(backupDir, skillDir);
        } catch {
          // Best-effort restore of previous folder.
        }
        throw swapErr;
      }
      try {
        fs.rmSync(backupDir, { recursive: true, force: true, maxRetries: 3 });
      } catch (err) {
        // The new skill is in place; a locked backup only leaves a hidden folder.
        logToFile(
          `downloadSkill: could not remove ${backupDir}: ${String(err)}`,
        );
      }
    } else {
      await moveDir(stagingDir, skillDir);
      stagingDir = undefined;
    }

    installedThisRun.set(skillDir, skillEntry.downloadUrl);
    logToFile(
      `downloadSkill: installed ${skillEntry.id} from ${skillEntry.downloadUrl} (${fileCount} files)`,
    );
    // The installed variant is a skill program's identity dimension in analytics.
    analytics.wizardCapture('skill installed', {
      skill_id: skillEntry.id,
      platform: process.platform,
    });
    return { success: true };
  } catch (err: any) {
    logToFile(`downloadSkill: error: ${err.message}`);
    if (stagingDir) {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {
        // The install has failed either way.
      }
    }
    // A skill-less run still reports success — keep the failure visible.
    analytics.wizardCapture('skill install failed', {
      skill_id: skillEntry.id,
      step,
      platform: process.platform,
      error: String(err.message).slice(0, 500),
    });
    return { success: false, error: err.message };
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
