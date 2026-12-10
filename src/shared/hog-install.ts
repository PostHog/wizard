/**
 * Installing hog, the PostHog command line, on a person's request. The install
 * script puts it on the machine, and Homebrew stands in where the script can't
 * run. hog is only ever installed on the machine, never into a project.
 *
 * `hogMachine` is the one boundary every caller goes through: the install
 * screen, the agent's `install_hog` tool and `wizard cli add`. Tests replace
 * its methods.
 */
import { spawn } from 'node:child_process';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  findTrustedBinary,
  findTrustedCommand,
  trustedCommandEnv,
  type TrustedCommand,
} from '@shared/trusted-command';

export const HOG_PACKAGE = 'hog';
const HOG_HOMEBREW_FORMULA = 'posthog/tap/hog';
const HOG_INSTALL_SCRIPT_URL = 'https://posthog.com/install.sh';
const HOG_INSTALL_POWERSHELL_URL = 'https://posthog.com/install.ps1';

/** What a person runs to install hog on macOS and Linux. */
export const HOG_INSTALL_SCRIPT_COMMAND = `curl -fsSL ${HOG_INSTALL_SCRIPT_URL} | sh`;

/** Where the install script puts hog on macOS and Linux. */
const SCRIPT_BIN_DIR = path.join(os.homedir(), '.local', 'bin');

/** The install script's hog as a shell in a new session writes it, before the PATH picks it up. */
const HOG_SCRIPT_COMMAND = '~/.local/bin/hog';

/** Where a run's session keeps the person's answer to the hog install offer. */
export const HOG_OFFER_CONTEXT_KEY = 'hogInstallOffer';

/** Where a run's session keeps the hog it found, so each reader looks once. */
export const HOG_FOUND_CONTEXT_KEY = 'hogFound';

export enum HogOfferAnswer {
  Declined = 'declined',
  Installed = 'installed',
  Failed = 'failed',
}

export enum HogInstallMethod {
  Homebrew = 'homebrew',
  InstallScript = 'install-script',
}

export type HogInstallPlan = {
  method: HogInstallMethod;
  /** The command as a person would type it. */
  command: string;
  executable: string;
  args: string[];
  env: NodeJS.ProcessEnv;
};

export interface InstalledHog {
  /** The hog executable on the machine. */
  path: string;
  /** The folder holding it, for the agent's PATH. Null for a hog the PATH has already. */
  binFolder: string | null;
  /** How the setup agent runs this hog itself. */
  command: TrustedCommand;
}

/** What `check` finds: the installed hog, or how to install it, which is null when nothing here can. */
export type HogCheck =
  | { hog: InstalledHog; plan: null }
  | { hog: null; plan: HogInstallPlan | null };

export type HogInstallOutcome = {
  /** True only when the install command succeeded and left a hog to find. */
  ok: boolean;
  /** The end of the command's output, for a failure message. */
  output: string;
  /** The hog the install left, found the way `check` finds one. */
  hog: InstalledHog | null;
};

/** The hog a session keeps: where it is and how a shell runs it. */
export type HogFound = {
  path: string;
  /** `hog`, or the install script's path when a new shell's PATH lacks it. */
  shellCommand: string;
};

/**
 * The only variables an installer or a version probe sees. A copy of this
 * process's environment would hand them the gateway token and every other
 * secret the run holds. Windows names match in any case.
 */
const CHILD_ENV_KEYS = new Set([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'TMPDIR',
  'TMP',
  'TEMP',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'COMSPEC',
  'PATHEXT',
  'HOMEDRIVE',
  'HOMEPATH',
  'PROGRAMDATA',
  'PROGRAMFILES',
]);

/** This process's allowlisted variables, with a PATH that skips project folders. */
export function childEnv(installDir: string): NodeJS.ProcessEnv {
  const allowed = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      CHILD_ENV_KEYS.has(key.toUpperCase()),
    ),
  );
  return trustedCommandEnv(installDir, allowed);
}

/** A version hog printed, such as `1.2.0`, and nothing else from its output. */
const VERSION = /\b\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?\b/;

const OUTPUT_LIMIT = 4000;

const VERSION_TIMEOUT_MS = 10_000;

/** The hog the install script leaves, which is `hog.exe` on Windows. */
function scriptHogPath(platform: NodeJS.Platform): string {
  const file = platform === 'win32' ? `${HOG_PACKAGE}.exe` : HOG_PACKAGE;
  return path.join(SCRIPT_BIN_DIR, file);
}

/** The machine's hog: the install script's folder first, then the trusted PATH. */
function locate(
  installDir: string,
  platform: NodeJS.Platform,
): InstalledHog | null {
  const machine = findTrustedCommand(HOG_PACKAGE, installDir, [
    scriptHogPath(platform),
  ]);
  if (!machine) return null;

  // A JavaScript hog runs through node, so its folder is no bin folder; it came off the PATH.
  const script = machine.prefixArgs[0];
  return script
    ? { path: script, binFolder: null, command: machine }
    : {
        path: machine.executable,
        binFolder: path.dirname(machine.executable),
        command: machine,
      };
}

function homebrewPlan(installDir: string): HogInstallPlan | null {
  const brew = findTrustedBinary('brew', installDir);
  if (!brew) return null;

  const args = ['install', HOG_HOMEBREW_FORMULA];
  return {
    method: HogInstallMethod.Homebrew,
    command: ['brew', ...args].join(' '),
    executable: brew,
    args,
    env: childEnv(installDir),
  };
}

/** `value` as one shell word, so a path with spaces or shell characters stays literal. */
function shellQuote(value: string): string {
  return /^[\w./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

function scriptPlan(
  installDir: string,
  platform: NodeJS.Platform,
): HogInstallPlan | null {
  if (platform === 'win32') {
    const powershell = findTrustedBinary('powershell', installDir);
    if (!powershell) return null;

    const script = `irm ${HOG_INSTALL_POWERSHELL_URL} | iex`;
    return {
      method: HogInstallMethod.InstallScript,
      command: `powershell -c "${script}"`,
      executable: powershell,
      args: ['-NoProfile', '-Command', script],
      env: childEnv(installDir),
    };
  }

  const sh = findTrustedBinary('sh', installDir);
  const curl = findTrustedBinary('curl', installDir);
  if (!sh || !curl) return null;

  // The checked binaries by absolute path: inside the pipeline, bare names would be looked up through PATH again.
  const script = `${shellQuote(
    curl,
  )} -fsSL ${HOG_INSTALL_SCRIPT_URL} | ${shellQuote(sh)}`;
  return {
    method: HogInstallMethod.InstallScript,
    command: script,
    executable: sh,
    args: ['-c', script],
    env: childEnv(installDir),
  };
}

/** Puts the machine hog's folder at the end of this process's PATH, so the agent's commands find hog without it shadowing anything. */
export function putHogOnPath(hog: InstalledHog): void {
  if (!hog.binFolder) return;
  const entries = (process.env.PATH ?? '').split(path.delimiter);
  if (!entries.includes(hog.binFolder)) {
    process.env.PATH = [...entries, hog.binFolder]
      .filter(Boolean)
      .join(path.delimiter);
  }
}

/** Run a command without a shell, keeping the end of its output. */
function run(
  executable: string,
  args: string[],
  options: { cwd?: string; env: NodeJS.ProcessEnv; timeout?: number },
): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    let output = '';
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-OUTPUT_LIMIT);
    };

    const child = spawn(executable, args, {
      ...options,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.once('error', (error) =>
      resolve({ ok: false, output: `${output}${error.message}` }),
    );
    child.once('close', (code) =>
      resolve({ ok: code === 0, output: output.trim() }),
    );
  });
}

export const hogMachine = {
  /** The installed hog, or how to install it on the machine: the install script first, then Homebrew. */
  check(
    installDir: string,
    { platform = process.platform }: { platform?: NodeJS.Platform } = {},
  ): HogCheck {
    const hog = locate(installDir, platform);
    if (hog) return { hog, plan: null };

    return {
      hog: null,
      plan: scriptPlan(installDir, platform) ?? homebrewPlan(installDir),
    };
  },

  /**
   * Run the plan, then find the hog it left and put its folder on this
   * process's PATH. A pipe into `sh` exits 0 even when the download gave it no
   * script, so only a hog found afterwards counts as installed.
   */
  async install(
    plan: HogInstallPlan,
    installDir: string,
  ): Promise<HogInstallOutcome> {
    const done = await run(plan.executable, plan.args, {
      cwd: installDir,
      env: plan.env,
    });
    const hog = done.ok ? locate(installDir, process.platform) : null;
    if (hog) putHogOnPath(hog);
    return { ok: hog !== null, output: done.output, hog };
  },

  /** The version hog reports, as a bare version number, or null when it reports none. */
  async version(hog: InstalledHog, installDir: string): Promise<string | null> {
    const { executable, prefixArgs } = hog.command;
    const done = await run(executable, [...prefixArgs, '--version'], {
      env: childEnv(installDir),
      timeout: VERSION_TIMEOUT_MS,
    });
    return done.ok ? VERSION.exec(done.output)?.[0] ?? null : null;
  },
};

/**
 * Whether the run must not install hog: in CI, or when the person turned the
 * install down before the run, or it failed. Nothing offers it again then.
 */
export function hogInstallRefused(session: {
  ci: boolean;
  frameworkContext: Record<string, unknown>;
}): boolean {
  if (session.ci) return true;

  const answer = session.frameworkContext[HOG_OFFER_CONTEXT_KEY];
  return answer === HogOfferAnswer.Declined || answer === HogOfferAnswer.Failed;
}

/** The session's hog, found once and kept in its framework context. */
export function foundHog(session: {
  installDir: string;
  frameworkContext: Record<string, unknown>;
}): HogFound | null {
  const kept = session.frameworkContext[HOG_FOUND_CONTEXT_KEY];
  if (kept !== undefined) return kept as HogFound | null;

  const { hog } = hogMachine.check(session.installDir);
  const found = hog && toHogFound(hog);
  session.frameworkContext[HOG_FOUND_CONTEXT_KEY] = found;
  return found;
}

/** What a session keeps of a hog: no command, so no environment ends up in it. */
export function toHogFound(hog: InstalledHog): HogFound {
  return {
    path: hog.path,
    shellCommand:
      hog.binFolder === SCRIPT_BIN_DIR ? HOG_SCRIPT_COMMAND : HOG_PACKAGE,
  };
}
