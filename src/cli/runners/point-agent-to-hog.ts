import { IS_DEV } from '@shared/constants';
import { consoleLog } from '@shared/console-log';
import { detectCodingAgent } from '@shared/coding-agent';
import { ErrorCodes, emitWizardError } from '@shared/errors';
import { getLauncher } from '@shared/launcher';
import { endWith } from './signals';

/**
 * Ends the run with 1 and points the agent to `hog setup` when a coding agent
 * starts an interactive setup. Returns whether it did.
 *
 * A launcher such as hog already decided a person is at the keyboard, so the
 * check is skipped then, which also keeps the two tools from sending someone
 * back and forth. A dev build skips it unless HOG_AGENT forces it, because
 * Wizard developers often run their build from a coding agent.
 */
export function pointAgentToHog(): boolean {
  if (getLauncher()) return false;

  const { agent, reason, forced } = detectCodingAgent();
  if (agent === undefined || (IS_DEV && !forced)) return false;

  consoleLog.intro('PostHog Wizard');
  consoleLog.log.error(
    `Wizard needs a person at the terminal, and a coding agent is running it (${reason}).\n` +
      "Coding agents set up PostHog with hog, PostHog's CLI. Run:\n" +
      '  npx hog setup\n' +
      'It gives you the setup steps one at a time.',
  );
  emitWizardError({
    code: ErrorCodes.CliAgentUseHog,
    message: `A coding agent (${agent}) started an interactive setup.`,
  });
  endWith(1);
  return true;
}
