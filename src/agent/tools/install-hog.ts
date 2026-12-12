/**
 * The `install_hog` agent tool: installs hog, the PostHog command line, on the
 * machine. The Wizard asks the person itself before it installs anything, so
 * consent never rests on the agent. The MCP server and the pi facade both
 * register it from here, so the two can't drift.
 */
import {
  hogMachine,
  putHogOnPath,
  type HogInstallMethod,
  type HogInstallPlan,
  type InstalledHog,
} from '@shared/hog-install';
import { logToFile } from '@utils/debug';
import type { WizardAskBridge } from '../wizard-ask-bridge';
import { WIZARD_TOOL_NAMES, allowsWizardTool } from './tools';

export const INSTALL_HOG_TOOL_NAME = 'install_hog';

export const INSTALL_HOG_TOOL_DESCRIPTION =
  "Install hog, the PostHog command line, on this machine. The Wizard asks the person before it installs anything, so don't ask first. It runs PostHog's install script, or Homebrew where the script can't run, and puts hog on this run's PATH. Returns JSON with `status`: `installed` or `already_installed` with the hog `path` and `version`; `declined` when the person said no; `unavailable` when nobody can answer; or `failed` with a `code`.";

/** Opt-in: only a program or task whose allow list names it, and whose run doesn't deny it, gets the tool. */
export function allowsInstallHog(
  allowedTools: readonly string[] | undefined,
  deniedTools: readonly string[] | undefined,
): boolean {
  const names = [WIZARD_TOOL_NAMES.installHog, INSTALL_HOG_TOOL_NAME] as const;
  return (
    allowsWizardTool(allowedTools, ...names) &&
    !allowsWizardTool(deniedTools, ...names)
  );
}

/** Fixed result codes: nothing an installer printed reaches the model. */
export type InstallHogResult =
  | {
      status: 'installed';
      method: HogInstallMethod;
      path: string;
      version: string | null;
    }
  | { status: 'already_installed'; path: string; version: string | null }
  | { status: 'declined' }
  | { status: 'unavailable' }
  | { status: 'failed'; code: 'no_install_method' | 'install_failed' };

const ASK_ID = 'install-hog';
const INSTALL = 'install';

/** The Wizard's own question before an install, so a person always sees the exact command. */
export async function askToInstallHog(
  bridge: WizardAskBridge,
  plan: HogInstallPlan,
): Promise<boolean> {
  const { answers } = await bridge.request({
    subject: 'hog-install',
    questions: [
      {
        id: ASK_ID,
        kind: 'single',
        prompt: `Install hog, the PostHog command line, on this machine?\n\nThis runs: ${plan.command}`,
        options: [
          { label: 'Install hog', value: INSTALL },
          { label: 'Not now', value: 'skip' },
        ],
      },
    ],
  });
  return answers[ASK_ID] === INSTALL;
}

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

/**
 * Install hog once the person says yes, or report the one installed already.
 * Without `bridge`, as in CI, nobody can answer, so nothing is installed.
 */
export async function installHog(
  installDir: string,
  bridge: WizardAskBridge | undefined,
): Promise<InstallHogResult> {
  const { hog, plan } = hogMachine.check(installDir);
  if (hog) {
    return {
      status: 'already_installed',
      ...(await describe(hog, installDir)),
    };
  }

  if (!plan) return { status: 'failed', code: 'no_install_method' };
  if (!bridge) return { status: 'unavailable' };
  if (!(await askToInstallHog(bridge, plan))) return { status: 'declined' };

  const done = await hogMachine.install(plan, installDir);
  if (!done.ok || !done.hog) {
    logToFile(`install_hog: \`${plan.command}\` failed: ${done.output}`);
    return { status: 'failed', code: 'install_failed' };
  }
  return {
    status: 'installed',
    method: plan.method,
    ...(await describe(done.hog, installDir)),
  };
}
