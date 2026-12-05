import type { Arguments, Options } from 'yargs';

import { runWizard, runWizardCI, runWizardHeadless } from '@cli/runners';
import { endWith, trackWork } from '../../runners/signals';
import { isHeadless } from '@shared/headless-mode';
import type { ProgramConfig } from '@programs/types';

import { skillProgramOptions } from '../skill-program-options';
import { ErrorCodes } from '@shared/errors';
import { emitWizardError } from '@shared/errors';

/**
 * Dispatch a parsed yargs invocation to the wizard runner. Applies the
 * program's `mapCliOptions` transform, then routes to `runWizardHeadless`,
 * `runWizardCI`, or `runWizard` based on the headless / `--ci` flags.
 *
 * Every command file used to inline this; the factories call it instead.
 */
/**
 * Run a command's async body as fire-and-forget while still surfacing failures.
 * yargs handlers are synchronous, so async work kicks off a detached promise —
 * without this, a rejection becomes an unhandled promise rejection (no message,
 * wrong exit code). This awaits the work and turns any error into a clean
 * message + non-zero exit.
 */
export function runCommandHandler(work: () => void | Promise<void>): void {
  trackWork(
    (async () => {
      try {
        await work();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        process.stderr.write(`\n\x1b[1;91m✖ ${msg}\x1b[0m\n\n`);
        emitWizardError({ code: ErrorCodes.InternalUnhandled, message: msg });
        endWith(1);
      }
    })(),
  );
}

export function dispatchProgram(config: ProgramConfig, argv: Arguments): void {
  const argvRecord: Record<string, unknown> = { ...argv };
  const extras = config.mapCliOptions?.(argvRecord) ?? {};
  const options = { ...argvRecord, ...extras };
  if (isHeadless(options)) {
    // Same non-interactive pipeline `--ci` uses; validation (api-key,
    // install-dir, region) is owned by runNonInteractive.
    runWizardHeadless(config, options);
  } else if (options.ci) {
    runWizardCI(config, options);
  } else {
    runWizard(config, options);
  }
}

/**
 * Merge the standard skill-program flags (`--debug`, `--install-dir`, etc.)
 * with any program-specific options declared on `cliOptions`.
 *
 * Program-specific options shadow the standard ones — that's intentional, so
 * a program can override a default flag if it ever needs to.
 */
export function mergeCommandOptions(
  config: ProgramConfig,
): Record<string, Options> {
  return {
    ...skillProgramOptions,
    ...((config.cliOptions ?? {}) as Record<string, Options>),
  };
}
