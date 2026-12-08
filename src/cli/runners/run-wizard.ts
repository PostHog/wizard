/** The TUI command runner: parse the launch values, start the TUI host, and exit with its code. */
import type { ProgramConfig, SessionArgs } from '@programs/types';
import type { Harness, Sequence } from '@shared/constants';
import { resolve } from 'node:path';
import { runtimeEnv } from '@env';
import { resolveNoTelemetry } from './resolve-no-telemetry';
import { ErrorCodes, emitWizardError } from '@shared/errors';
import { runDiscoveryTest, wantsDiscoveryTest } from './run-discovery-test';
import { endWith, withSignals } from './signals';
import { pointAgentToHog } from './point-agent-to-hog';

/** The TUI session a command's parsed options launch: a program's run or a tool's screens. */
export function tuiSessionArgs(
  options: Record<string, unknown>,
): SessionArgs & { integrate?: boolean } {
  return {
    debug: options.debug as boolean | undefined,
    localDev: options.localDev as boolean | undefined,
    localMcp: options.localMcp as boolean | undefined,
    localPosthog: options.localPosthog as boolean | undefined,
    installDir: resolve((options.installDir as string) || process.cwd()),
    ci: false,
    apiKey: options.apiKey as string | undefined,
    projectId: options.projectId as string | undefined,
    baseUrl: options.baseUrl as string | undefined,
    benchmark: options.benchmark as boolean | undefined,
    yaraReport: options.yaraReport as boolean | undefined,
    noTelemetry: resolveNoTelemetry(options),
    harness: options.harness as Harness | undefined,
    sequence: options.sequence as Sequence | undefined,
    model: options.model as string | undefined,
    integrate: options.integrate as boolean | undefined,
    captureAio: options.captureAio as boolean | undefined,
  };
}

/** Run a full wizard program in the TUI. */
export function runWizard(
  config: ProgramConfig,
  options: Record<string, unknown>,
): void {
  if (wantsDiscoveryTest(options)) return runDiscoveryTest(config, options);
  // Discovery only has no screens: it is a non-interactive run that stops at its project selection.
  if (options.discoveryOnly === true) {
    const message =
      '--discovery-only needs a non-interactive run: pass it with --api-key and --install-dir in headless or CI mode.';
    process.stderr.write(`${message}\n`);
    emitWizardError({ code: ErrorCodes.CliBadArgs, message });
    endWith(1);
  }
  withSignals(async (signal) => {
    await pointAgentToHog(options, config);
    // Loaded here, not at startup: a headless run never loads the TUI.
    const { runTui } = await import('@tui');
    return runTui(config, {
      session: tuiSessionArgs(options),
      skillId: options.skillId as string | undefined,
      taskStreamLog: options.taskStreamLog as string | undefined,
      runId:
        (options.runId as string | undefined) ??
        runtimeEnv('POSTHOG_WIZARD_RUN_ID'),
      signal,
    });
  });
}
