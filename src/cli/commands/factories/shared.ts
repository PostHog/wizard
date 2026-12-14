import type { Arguments, Options } from 'yargs';

import { runWizard, runWizardCI, runWizardHeadless } from '@cli/runners';
import { endWith, RunEnded } from '../../runners/signals';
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
 * Run a command's async body and turn a failure into a clean message and a
 * non-zero exit, instead of an unhandled rejection. The handler returns the
 * promise, so the run waits for it.
 */
export async function runCommandHandler(
  work: () => void | Promise<void>,
): Promise<void> {
  try {
    await work();
  } catch (err) {
    if (err instanceof RunEnded) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`\n\x1b[1;91m✖ ${msg}\x1b[0m\n\n`);
    emitWizardError({ code: ErrorCodes.InternalUnhandled, message: msg });
    endWith(1);
  }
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
