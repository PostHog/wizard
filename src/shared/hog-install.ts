/**
 * Installing hog, the PostHog command line, on a person's request. The install
 * script puts it on the machine; Homebrew, then a dev dependency of a
 * JavaScript project, stand in where the script can't run.
 *
 * `hogMachine` is the one boundary every caller goes through: the install
 * screen, the agent's `install_hog` tool and `wizard cli add`. Tests replace
 * its methods.
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  findTrustedBinary,
  findTrustedCommand,
  trustedCommandEnv,
  type TrustedCommand,
} from '@shared/trusted-command';
import {
  getInstalledPackageVersion,
  hasDeclaredDependency,
  parsePackageJson,
  type PackageJson,
} from '@utils/package-json';
import { nodePackageManagerFor } from '@utils/package-manager';

export const HOG_PACKAGE = 'hog';
const HOG_HOMEBREW_FORMULA = 'posthog/tap/hog';
const HOG_INSTALL_SCRIPT_URL = 'https://posthog.com/install.sh';
const HOG_INSTALL_POWERSHELL_URL = 'https://posthog.com/install.ps1';

/** What a person runs to install hog on macOS and Linux. */
export const HOG_INSTALL_SCRIPT_COMMAND = `curl -fsSL ${HOG_INSTALL_SCRIPT_URL} | sh`;

/** Where the install script puts hog on macOS and Linux. */
const SCRIPT_BIN_DIR = path.join(os.homedir(), '.local', 'bin');

/** The install script's hog as a shell in a new session writes it, before the PATH picks it up. */
export const HOG_SCRIPT_COMMAND = '~/.local/bin/hog';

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
  DevDependency = 'dev-dependency',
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
  /** The hog executable, or the project's hog shim. */
  path: string;
  /** The folder holding it, for the agent's PATH. Null for a hog the PATH has already. */
  binFolder: string | null;
  /** How the setup agent runs this hog itself. Null for a project's hog, which it never runs. */
  command: TrustedCommand | null;
}

/** What `check` finds: the installed hog, or how to install it, which is null when nothing here can. */
export type HogCheck =
  | { hog: InstalledHog; plan: null }
  | { hog: null; plan: HogInstallPlan | null };

export type HogInstallOutcome = {
  ok: boolean;
  /** The end of the command's output, for a failure message. */
  output: string;
  /** The hog the install left, found the way `check` finds one. */
  hog: InstalledHog | null;
};

/** The hog a session keeps: where it is and how a shell runs it. */
export type HogFound = {
  path: string;
  /** `hog`, or the install script's path when a new shell's PATH lacks it. Null for a project's hog. */
  shellCommand: string | null;
};

const DEV_FLAG: Record<string, string> = {
  bun: '-d',
  yarn: '-D',
  pnpm: '-D',
  npm: '--save-dev',
};

const OUTPUT_LIMIT = 4000;

const VERSION_TIMEOUT_MS = 10_000;

function readManifest(installDir: string): PackageJson | null {
  try {
    return parsePackageJson(
      fs.readFileSync(path.join(installDir, 'package.json'), 'utf8'),
    );
  } catch {
    return null;
  }
}

/** The machine's hog, then the one the project lists as a dependency, which may not be installed yet. */
function locate(
  installDir: string,
  manifest: PackageJson | null,
): InstalledHog | null {
  const machine = findTrustedCommand(HOG_PACKAGE, installDir, [
    path.join(SCRIPT_BIN_DIR, HOG_PACKAGE),
  ]);
  if (machine) {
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

  if (!manifest || !hasDeclaredDependency(HOG_PACKAGE, manifest)) return null;
  const shim = path.join(
    installDir,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? `${HOG_PACKAGE}.cmd` : HOG_PACKAGE,
  );
  return { path: shim, binFolder: path.dirname(shim), command: null };
}

function devDependencyPlan(
  installDir: string,
  manifest: PackageJson,
): HogInstallPlan | null {
  const manager = nodePackageManagerFor(installDir);
  const found = findTrustedCommand(manager.name, installDir);
  if (!found) return null;

  // A workspace root refuses a plain add without the manager's root flag.
  const workspaceRoot =
    'workspaces' in manifest ||
    fs.existsSync(path.join(installDir, 'pnpm-workspace.yaml'));
  const [, ...addArgs] = manager.installCommand.split(' ');
  const args = [
    ...addArgs,
    DEV_FLAG[manager.name],
    HOG_PACKAGE,
    ...(workspaceRoot && manager.flags ? [manager.flags] : []),
  ];
  return {
    method: HogInstallMethod.DevDependency,
    command: [manager.name, ...args].join(' '),
    executable: found.executable,
    args: [...found.prefixArgs, ...args],
    env: found.env,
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
    env: trustedCommandEnv(installDir),
  };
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
      env: trustedCommandEnv(installDir),
    };
  }

  const sh = findTrustedBinary('sh', installDir);
  if (!sh || !findTrustedBinary('curl', installDir)) return null;

  return {
    method: HogInstallMethod.InstallScript,
    command: HOG_INSTALL_SCRIPT_COMMAND,
    executable: sh,
    args: ['-c', HOG_INSTALL_SCRIPT_COMMAND],
    env: trustedCommandEnv(installDir),
  };
}

/** Puts hog's folder at the end of this process's PATH, so the agent's commands find hog without it shadowing anything. */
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
  /**
   * The installed hog, or how to install it. The install script comes first,
   * so hog stays on the machine for every project. `machineOnly` rules out
   * adding it to a project.
   */
  check(
    installDir: string,
    {
      platform = process.platform,
      machineOnly = false,
    }: { platform?: NodeJS.Platform; machineOnly?: boolean } = {},
  ): HogCheck {
    const manifest = machineOnly ? null : readManifest(installDir);
    const hog = locate(installDir, manifest);
    if (hog) return { hog, plan: null };

    return {
      hog: null,
      plan:
        scriptPlan(installDir, platform) ??
        homebrewPlan(installDir) ??
        (manifest ? devDependencyPlan(installDir, manifest) : null),
    };
  },

  /** Run the plan in the project, then find the hog it left and put its folder on this process's PATH. */
  async install(
    plan: HogInstallPlan,
    installDir: string,
  ): Promise<HogInstallOutcome> {
    const done = await run(plan.executable, plan.args, {
      cwd: installDir,
      env: plan.env,
    });
    const hog = done.ok ? locate(installDir, readManifest(installDir)) : null;
    if (hog) putHogOnPath(hog);
    return { ...done, hog };
  },

  /** The hog's version, from hog itself, or from the installed package for a project's hog, which nothing here runs. */
  async version(hog: InstalledHog, installDir: string): Promise<string | null> {
    if (!hog.command) {
      return getInstalledPackageVersion(HOG_PACKAGE, installDir) ?? null;
    }
    const { executable, prefixArgs, env } = hog.command;
    const done = await run(executable, [...prefixArgs, '--version'], {
      env,
      timeout: VERSION_TIMEOUT_MS,
    });
    return done.ok ? done.output.split('\n')[0] || null : null;
  },
};

/** Whether the person turned the hog install down before the run, or it failed: either way, nothing offers it again. */
export function hogInstallRefused(session: {
  frameworkContext: Record<string, unknown>;
}): boolean {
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
  if (!hog.command) return { path: hog.path, shellCommand: null };
  return {
    path: hog.path,
    shellCommand:
      hog.binFolder === SCRIPT_BIN_DIR ? HOG_SCRIPT_COMMAND : HOG_PACKAGE,
  };
}
