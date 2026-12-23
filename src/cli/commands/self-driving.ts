import { SELF_DRIVING, Tool } from '@tools';
import { pointAgentToHog, tuiSessionArgs, withSignals } from '@cli/runners';
import { skillProgramOptions } from './skill-program-options';
import type { Command } from './command';

export const selfDrivingCommand: Command = {
  name: 'self-driving',
  description: SELF_DRIVING.description,
  options: { ...skillProgramOptions },
  check: (argv) => {
    if (argv.ci) {
      throw new Error(
        '`self-driving` cannot run in CI mode: it asks for GitHub access and whether to open draft PRs.',
      );
    }
    if (argv.discoveryOnly) {
      throw new Error(
        '`self-driving` has no discovery step, so it does not take --discovery-only.',
      );
    }
    return true;
  },
  handler: (argv) => {
    const options = { ...argv } as Record<string, unknown>;
    withSignals(async (signal) => {
      await pointAgentToHog(options, SELF_DRIVING);
      // Loaded here, not at startup: a console run never loads the TUI.
      const { runTuiTool } = await import('@tui');
      return runTuiTool(Tool.SelfDriving, {
        session: tuiSessionArgs(options),
        signal,
      });
    });
  },
};
