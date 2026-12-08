import type { SettingsManager } from '@earendil-works/pi-coding-agent';

/**
 * pi's settings for a Wizard session: the person's own pi settings from the
 * agent dir, and none from the project. A project's `.pi/settings.json` can
 * list packages, and pi installs a missing one with that file's `npmCommand`,
 * outside the Wizard's bash fence, before the agent runs. Pass the result to
 * both the resource loader and `createAgentSession`: left out, each builds its
 * own, which trusts the project.
 */
export function wizardPiSettings(
  settings: typeof SettingsManager,
  cwd: string,
  agentDir: string,
): SettingsManager {
  return settings.create(cwd, agentDir, { projectTrusted: false });
}
