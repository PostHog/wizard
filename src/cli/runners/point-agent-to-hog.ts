import { IS_PRODUCTION_BUILD } from '@env';
import { consoleLog } from '@shared/console-log';
import { detectCodingAgent } from '@shared/coding-agent';
import { ErrorCodes, emitWizardError } from '@shared/errors';
import { getLauncher } from '@shared/launcher';
import { endWith } from './signals';

/**
 * Ends the run with 1 and points the agent to `hog setup` when a coding agent
 * starts an interactive setup.
 *
 * A launcher such as hog already decided a person is at the keyboard, so the
 * check is skipped then, which also keeps the two tools from sending someone
 * back and forth. Only a published build checks the markers, because Wizard
 * developers often run their checkout from a coding agent; HOG_AGENT forces
 * the check in any build.
 */
export function pointAgentToHog(): void {
  if (getLauncher()) return;

  const { agent, reason, forced } = detectCodingAgent();
  if (agent === undefined || (!IS_PRODUCTION_BUILD && !forced)) return;

  consoleLog.intro('PostHog Wizard');
  consoleLog.log.error(
    `Wizard needs a person at the terminal, and a coding agent is running it (${reason}).\n` +
      "Coding agents set up PostHog with hog, PostHog's CLI. Run:\n" +
      '  npx hog setup\n' +
      'It gives you the setup steps one at a time.',
  );
  emitWizardError({
    code: ErrorCodes.CliAgentUseHog,
    // Fixed text: `agent` can be the raw AI_AGENT value, which the caller chose.
    message: 'A coding agent started an interactive setup.',
  });
  endWith(1);
}
