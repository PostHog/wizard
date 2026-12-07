/**
 * The `install_hog` agent tool: installs hog, the PostHog command line, after
 * the person agreed to it through `wizard_ask`. The MCP server and the pi
 * facade both register it from here, so the two can't drift.
 */
import {
  hogMachine,
  putHogOnPath,
  type HogInstallMethod,
  type InstalledHog,
} from '@shared/hog-install';
import { WIZARD_TOOL_NAMES, allowsWizardTool } from './tools';

export const INSTALL_HOG_TOOL_NAME = 'install_hog';

export const INSTALL_HOG_TOOL_DESCRIPTION =
  "Install hog, the PostHog command line. Call it only after the person agreed to the install through wizard_ask. It runs PostHog's install script, or Homebrew or a dev dependency of the project where the script can't run, and puts hog on this run's PATH. Returns JSON with `status`: `installed` or `already_installed` with the hog `path` and `version`, or `failed` with a `reason`.";

/** Opt-in: only a program or task whose allow list names it may install hog. */
export function allowsInstallHog(
  allowedTools: readonly string[] | undefined,
): boolean {
  return allowsWizardTool(
    allowedTools,
    WIZARD_TOOL_NAMES.installHog,
    INSTALL_HOG_TOOL_NAME,
  );
}

/** Most of a failed install's output the agent gets back. */
const REASON_LIMIT = 600;

export type InstallHogResult =
  | {
      status: 'installed';
      method: HogInstallMethod;
      path: string;
      version: string | null;
    }
  | { status: 'already_installed'; path: string; version: string | null }
  | { status: 'failed'; reason: string };

/** Puts hog on the agent's PATH and says where it is and which version. */
async function describe(
  hog: InstalledHog,
  installDir: string,
): Promise<{ path: string; version: string | null }> {
  putHogOnPath(hog);
  return {
    path: hog.path,
    version: await hogMachine.version(hog, installDir),
  };
}

/** Install hog for the agent, or report the one installed already. */
export async function installHog(
  installDir: string,
): Promise<InstallHogResult> {
  const { hog, plan } = hogMachine.check(installDir);
  if (hog) {
    return {
      status: 'already_installed',
      ...(await describe(hog, installDir)),
    };
  }

  if (!plan) {
    return {
      status: 'failed',
      reason:
        'Found no way to install hog here. The install script needs sh and curl (PowerShell on Windows), and the fallbacks need Homebrew or a JavaScript package manager.',
    };
  }

  const done = await hogMachine.install(plan, installDir);
  if (!done.ok) {
    return {
      status: 'failed',
      reason: `\`${plan.command}\` failed: ${done.output.slice(-REASON_LIMIT)}`,
    };
  }
  if (!done.hog) {
    return {
      status: 'failed',
      reason: `\`${plan.command}\` finished, but hog isn't where this run looks for it.`,
    };
  }
  return {
    status: 'installed',
    method: plan.method,
    ...(await describe(done.hog, installDir)),
  };
}
