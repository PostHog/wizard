/**
 * Installing hog, the PostHog command line, on a person's request. The install
 * script puts it on the machine; Homebrew, then a dev dependency of a
 * JavaScript project, stand in where the script can't run.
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
  BUN,
  NPM,
  PNPM,
  YARN_V1,
  YARN_V2,
  type PackageManager,
} from '@utils/package-manager';

export const HOG_PACKAGE = 'hog';
export const HOG_HOMEBREW_FORMULA = 'posthog/tap/hog';
export const HOG_INSTALL_SCRIPT_URL = 'https://posthog.com/install.sh';
export const HOG_INSTALL_POWERSHELL_URL = 'https://posthog.com/install.ps1';

/** What a person runs to install hog on macOS and Linux. */
export const HOG_INSTALL_SCRIPT_COMMAND = `curl -fsSL ${HOG_INSTALL_SCRIPT_URL} | sh`;

/** Where the install script puts hog on macOS and Linux. */
const SCRIPT_BIN_DIR = path.join(os.homedir(), '.local', 'bin');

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

export type HogInstallResult = { ok: boolean; output: string };

/** Lockfile order: the first match picks the manager, npm without one. */
const MANAGERS: readonly PackageManager[] = [BUN, YARN_V1, YARN_V2, PNPM, NPM];

const DEV_FLAG: Record<string, string> = {
  bun: '-d',
  yarn: '-D',
  pnpm: '-D',
  npm: '--save-dev',
};

const OUTPUT_LIMIT = 4000;

function readPackageJson(installDir: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(
      fs.readFileSync(path.join(installDir, 'package.json'), 'utf8'),
    );
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function listsHog(manifest: Record<string, unknown>): boolean {
  return ['dependencies', 'devDependencies'].some((field) => {
    const deps = manifest[field];
    return !!deps && typeof deps === 'object' && HOG_PACKAGE in deps;
  });
}

/** The install script's hog as a shell in a new session writes it, before the PATH picks it up. */
export const HOG_SCRIPT_COMMAND = '~/.local/bin/hog';

/** Where a run's session keeps the person's answer to the hog install offer. */
export const HOG_OFFER_CONTEXT_KEY = 'hogInstallOffer';

export enum HogOfferAnswer {
  Declined = 'declined',
  Installed = 'installed',
  Failed = 'failed',
}

/** A trusted hog on the PATH or where the install script puts it, or null. */
export function findHog(installDir: string): TrustedCommand | null {
  return findTrustedCommand(HOG_PACKAGE, installDir, [
    path.join(SCRIPT_BIN_DIR, HOG_PACKAGE),
  ]);
}

/** Whether hog is on the PATH or where the install script puts it, or a dependency of the project. */
export function hogIsInstalled(installDir: string): boolean {
  const manifest = readPackageJson(installDir);
  return (
    (manifest !== null && listsHog(manifest)) || findHog(installDir) !== null
  );
}

/** How a shell runs the installed hog: `hog`, or the install script's path when the PATH has no other. Null when hog isn't installed. */
export function hogShellCommand(installDir: string): string | null {
  const found = findHog(installDir);
  if (!found) return null;
  return path.dirname(found.executable) === SCRIPT_BIN_DIR
    ? HOG_SCRIPT_COMMAND
    : HOG_PACKAGE;
}

export interface InstalledHog {
  /** The hog executable, or the project's hog shim. */
  path: string;
  /** The folder holding it, for the agent's PATH. Null for a hog the PATH has already. */
  binFolder: string | null;
  /** How the setup agent runs this hog itself. Null for a project's hog, which it never runs. */
  command: TrustedCommand | null;
}

/** The hog on this machine, or the one the project lists as a dependency, or null. */
export function locateHog(installDir: string): InstalledHog | null {
  const machine = findHog(installDir);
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

  const manifest = readPackageJson(installDir);
  const shim = path.join(
    installDir,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? `${HOG_PACKAGE}.cmd` : HOG_PACKAGE,
  );
  if (!manifest || !listsHog(manifest) || !fs.existsSync(shim)) return null;
  return { path: shim, binFolder: path.dirname(shim), command: null };
}

function devDependencyPlan(
  installDir: string,
  manifest: Record<string, unknown>,
): HogInstallPlan | null {
  const manager =
    MANAGERS.find((candidate) => candidate.detect({ installDir })) ?? NPM;
  const found = findTrustedCommand(manager.name, installDir);
  if (!found) return null;

  // A workspace root refuses a plain add without the manager's root flag.
  const workspaceRoot =
    'workspaces' in manifest ||
    fs.existsSync(path.join(installDir, 'pnpm-workspace.yaml'));
  const args = [
    manager === NPM ? 'install' : 'add',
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

/**
 * How to install hog on this machine, or null when it is installed already
 * or nothing here can install it. The install script comes first, so hog
 * stays on the machine for every project. `machineOnly` rules out adding it
 * to a project.
 */
export function planHogInstall(
  installDir: string,
  platform: NodeJS.Platform = process.platform,
  machineOnly = false,
): HogInstallPlan | null {
  if (hogIsInstalled(installDir)) return null;

  const manifest = machineOnly ? null : readPackageJson(installDir);
  return (
    scriptPlan(installDir, platform) ??
    homebrewPlan(installDir) ??
    (manifest ? devDependencyPlan(installDir, manifest) : null)
  );
}

/** Puts a folder at the end of this process's PATH, so the agent's commands find hog without it shadowing anything. */
export function addToPath(folder: string): void {
  const entries = (process.env.PATH ?? '').split(path.delimiter);
  if (!entries.includes(folder)) {
    process.env.PATH = [...entries, folder]
      .filter(Boolean)
      .join(path.delimiter);
  }
}

/** Run the plan's command in the project, keeping the end of its output for a failure message. */
export function runHogInstall(
  plan: HogInstallPlan,
  installDir: string,
): Promise<HogInstallResult> {
  return new Promise((resolve) => {
    let output = '';
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-OUTPUT_LIMIT);
    };

    const child = spawn(plan.executable, plan.args, {
      cwd: installDir,
      env: plan.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.once('error', (error) =>
      resolve({ ok: false, output: `${output}${error.message}` }),
    );
    child.once('close', (code) => {
      const ok = code === 0;
      if (
        ok &&
        plan.method === HogInstallMethod.InstallScript &&
        process.platform !== 'win32'
      ) {
        addToPath(SCRIPT_BIN_DIR);
      }
      resolve({ ok, output: output.trim() });
    });
  });
}
