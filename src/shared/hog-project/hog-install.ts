/**
 * Installing hog, the PostHog command line, on a person's request: as a dev
 * dependency of a JavaScript project, with Homebrew, or with its install
 * script, whichever the machine has first.
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  findTrustedBinary,
  findTrustedCommand,
  trustedCommandEnv,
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
export const HOG_INSTALL_SCRIPT_URL =
  'https://releases.posthog.com/hog/install.sh';
export const HOG_INSTALL_POWERSHELL_URL =
  'https://releases.posthog.com/hog/install.ps1';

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

/** Whether hog is on the PATH, or a dependency of the project. */
export function hogIsInstalled(installDir: string): boolean {
  const manifest = readPackageJson(installDir);
  return (
    (manifest !== null && listsHog(manifest)) ||
    findTrustedCommand(HOG_PACKAGE, installDir) !== null
  );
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

  const script = `curl -fsSL ${HOG_INSTALL_SCRIPT_URL} | sh`;
  return {
    method: HogInstallMethod.InstallScript,
    command: script,
    executable: sh,
    args: ['-c', script],
    env: trustedCommandEnv(installDir),
  };
}

/**
 * How to install hog on this machine, or null when it is installed already
 * or nothing here can install it. A JavaScript project gets a dev dependency,
 * so everyone working in it has the same hog.
 */
export function planHogInstall(
  installDir: string,
  platform: NodeJS.Platform = process.platform,
): HogInstallPlan | null {
  if (hogIsInstalled(installDir)) return null;

  const manifest = readPackageJson(installDir);
  return (
    (manifest ? devDependencyPlan(installDir, manifest) : null) ??
    homebrewPlan(installDir) ??
    scriptPlan(installDir, platform)
  );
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
    child.once('close', (code) =>
      resolve({ ok: code === 0, output: output.trim() }),
    );
  });
}
