import type { SettingsManager } from '@earendil-works/pi-coding-agent';

/**
 * pi's settings for a Wizard session, held in memory: pi reads neither the
 * project's `.pi/settings.json` nor the person's `<agentDir>/settings.json`.
 * Either file can list packages, which pi installs with that file's
 * `npmCommand` outside the Wizard's bash fence, before the agent runs. With no
 * packages listed, pi resolves and installs none. Every other setting takes
 * pi's default; the Wizard passes the model and thinking level itself. Pass
 * the result to both the resource loader and `createAgentSession`: left out,
 * each builds its own from the files.
 */
export function wizardPiSettings(
  settings: typeof SettingsManager,
): SettingsManager {
  return settings.inMemory({}, { projectTrusted: false });
}
