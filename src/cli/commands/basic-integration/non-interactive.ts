import { consoleLog } from '@shared/console-log';
import { ErrorCodes } from '@shared/errors';
import { emitWizardError } from '@shared/errors';
import { endWith } from '../../runners/signals';
import { wizardCommand } from '@shared/launcher';

/** Print the "needs a TTY" error and end the run with 1. Used when no `--ci` flag and no TTY. */
export function failNonInteractive(): never {
  consoleLog.intro('PostHog Wizard');
  consoleLog.log.error(
    'This installer requires an interactive terminal (TTY) to run.\n' +
      'It appears you are running in a non-interactive environment.\n' +
      `Please run \`${wizardCommand()}\` in an interactive terminal.\n\n` +
      'For CI/CD environments, use --ci mode:\n' +
      `  ${wizardCommand()} --ci --region us --api-key phx_xxx`,
  );
  emitWizardError({
    code: ErrorCodes.CliInteractiveRequired,
    message: 'This installer requires an interactive terminal (TTY) to run.',
  });
  endWith(1);
}
