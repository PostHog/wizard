/**
 * The `install_hog` agent tool: installs hog, the PostHog command line, after
 * the person agreed to it through `wizard_ask`. The MCP server and the pi
 * facade both register it from here, so the two can't drift.
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  addToPath,
  HOG_PACKAGE,
  HogOfferAnswer,
  locateHog,
  planHogInstall,
  runHogInstall,
  type HogInstallMethod,
  type HogInstallPlan,
  type HogInstallResult,
  type InstalledHog,
} from '@shared/hog-project/hog-install';
import type { TrustedCommand } from '@shared/trusted-command';
import { WIZARD_TOOL_NAMES } from './tools';

export const INSTALL_HOG_TOOL_NAME = 'install_hog';

export const INSTALL_HOG_TOOL_DESCRIPTION =
  "Install hog, the PostHog command line. Call it only after the person agreed to the install through wizard_ask. It runs PostHog's install script, or Homebrew or a dev dependency of the project where the script can't run, and puts hog on this run's PATH. Returns JSON with `status`: `installed` or `already_installed` with the hog `path` and `version`, `declined` when the person turned the install down before this run (don't ask again), or `failed` with a `reason`.";

/** Opt-in: only a program or task whose allow list names it may install hog. */
export function allowsInstallHog(
  allowedTools: readonly string[] | undefined,
): boolean {
  return (allowedTools ?? []).some(
    (name) =>
      name === WIZARD_TOOL_NAMES.installHog || name === INSTALL_HOG_TOOL_NAME,
  );
}

/** Most of a failed install's output the agent gets back. */
const REASON_LIMIT = 600;

const VERSION_TIMEOUT_MS = 10_000;

export type InstallHogResult =
  | {
      status: 'installed';
      method: HogInstallMethod;
      path: string;
      version: string | null;
    }
  | { status: 'already_installed'; path: string; version: string | null }
  | { status: 'declined' }
  | { status: 'failed'; reason: string };

/** What the tool touches on the machine, so its tests swap in a fake. */
export interface HogInstallBoundary {
  locate(installDir: string): InstalledHog | null;
  plan(installDir: string): HogInstallPlan | null;
  install(plan: HogInstallPlan, installDir: string): Promise<HogInstallResult>;
  version(hog: InstalledHog, installDir: string): Promise<string | null>;
}

function runVersion(hog: TrustedCommand): Promise<string | null> {
  return new Promise((resolve) => {
    let output = '';
    const child = spawn(hog.executable, [...hog.prefixArgs, '--version'], {
      env: hog.env,
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
      timeout: VERSION_TIMEOUT_MS,
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    child.once('error', () => resolve(null));
    child.once('close', (code) =>
      resolve(code === 0 ? output.trim().split('\n')[0] || null : null),
    );
  });
}

/** A project's hog is never run by the setup agent, so its version comes from the installed package. */
function projectVersion(installDir: string): string | null {
  try {
    const manifest: unknown = JSON.parse(
      fs.readFileSync(
        path.join(installDir, 'node_modules', HOG_PACKAGE, 'package.json'),
        'utf8',
      ),
    );
    const version = (manifest as { version?: unknown } | null)?.version;
    return typeof version === 'string' ? version : null;
  } catch {
    return null;
  }
}

export const MACHINE_HOG_INSTALL: HogInstallBoundary = {
  locate: locateHog,
  plan: (installDir) => planHogInstall(installDir),
  install: runHogInstall,
  version: (hog, installDir) =>
    hog.command
      ? runVersion(hog.command)
      : Promise.resolve(projectVersion(installDir)),
};

/** Puts hog on the agent's PATH and describes it. */
async function reachable(
  hog: InstalledHog,
  installDir: string,
  machine: HogInstallBoundary,
): Promise<{ path: string; version: string | null }> {
  if (hog.binFolder) addToPath(hog.binFolder);
  return { path: hog.path, version: await machine.version(hog, installDir) };
}

/**
 * Install hog for the agent. An installed hog wins, then the person's answer
 * to the install offer before the run, so a declined offer is never undone.
 */
export async function installHog(
  installDir: string,
  savedAnswer: unknown,
  machine: HogInstallBoundary = MACHINE_HOG_INSTALL,
): Promise<InstallHogResult> {
  const existing = machine.locate(installDir);
  if (existing) {
    return {
      status: 'already_installed',
      ...(await reachable(existing, installDir, machine)),
    };
  }

  if (savedAnswer === HogOfferAnswer.Declined) return { status: 'declined' };

  const plan = machine.plan(installDir);
  if (!plan) {
    return {
      status: 'failed',
      reason:
        'Found no way to install hog here. The install script needs sh and curl (PowerShell on Windows), and the fallbacks need Homebrew or a JavaScript package manager.',
    };
  }

  const done = await machine.install(plan, installDir);
  if (!done.ok) {
    return {
      status: 'failed',
      reason: `\`${plan.command}\` failed: ${done.output.slice(-REASON_LIMIT)}`,
    };
  }

  const installed = machine.locate(installDir);
  if (!installed) {
    return {
      status: 'failed',
      reason: `\`${plan.command}\` finished, but hog isn't where this run looks for it.`,
    };
  }
  return {
    status: 'installed',
    method: plan.method,
    ...(await reachable(installed, installDir, machine)),
  };
}
