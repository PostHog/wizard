/** The non-interactive command runner: check the arguments, start the headless host, and exit with its code. */
import path from 'path';
import type { DiscoveryResult, ProgramConfig } from '@programs/types';
import { modeLabel, type NonInteractiveMode } from '@headless';
import type { Harness, Sequence } from '@shared/constants';
import { ErrorCodes, emitWizardError, type ErrorCode } from '@shared/errors';
import type { CloudRegion } from '@utils/types';
import { readEnvironment } from '@utils/environment';
import { readApiKeyFromEnv } from '@utils/env-api-key';
import { runtimeEnv } from '@env';
import { configureLogFileFromEnvironment } from '@utils/debug';
import { consoleLog } from '@shared/console-log';
import { resolveNoTelemetry } from './resolve-no-telemetry';
import {
  runDiscoveryTest,
  saveDiscoveryReport,
  wantsDiscoveryTest,
} from './run-discovery-test';
import { endWith, withSignals } from './signals';

/** The credentials every non-interactive mode accepts, for error messages. */
export const API_KEY_HINT =
  'personal API key phx_xxx or wizard-app OAuth access token pha_xxx';

/**
 * The single non-interactive validation layer: requires api-key and
 * install-dir. Every non-interactive entry point routes
 * through `runNonInteractive`, so this is the one place these checks live.
 * Exits 1 on the first failure; true when the options can run.
 */
export function validateNonInteractiveOptions(
  options: Record<string, unknown>,
  mode: NonInteractiveMode,
): boolean {
  const label = modeLabel(mode);
  if (!options.apiKey) {
    return refuse(
      ErrorCodes.ArgsMissingApiKey,
      `${label} mode requires --api-key (${API_KEY_HINT})`,
    );
  }
  if (!options.installDir) {
    return refuse(
      ErrorCodes.ArgsMissingInstallDir,
      `${label} mode requires --install-dir`,
      `${label} mode requires --install-dir (directory to install in)`,
    );
  }
  return true;
}

/**
 * Decide whether to warn about an unexpected `--api-key` prefix, and with what
 * message. Returns `null` when the key is acceptable.
 *
 * CI and headless accept the same two credentials: a personal API key (`phx_`)
 * and a `pha_` OAuth access token minted under the wizard's own OAuth
 * application (cloud runs, and the CI bot). Both authenticate the mint the
 * same way. Anything else is unexpected and warns.
 *
 * Extracted as a pure predicate so it can be unit-tested without a UI.
 */
export function keyPrefixWarning(apiKey: string | undefined): string | null {
  if (!apiKey || apiKey.startsWith('phx_') || apiKey.startsWith('pha_')) {
    return null;
  }
  const hint = apiKey.startsWith('phc_')
    ? ' (phc_ is a project/client key; expected a personal API key or a wizard-app token)'
    : '';
  return `--api-key does not start with "phx_" or "pha_"${hint}. Continuing anyway, but the LLM Gateway may reject it with a 401.`;
}

function warnOnUnexpectedKeyPrefix(apiKey: string | undefined): void {
  const message = keyPrefixWarning(apiKey);
  if (!message) return;
  consoleLog.intro('PostHog Wizard');
  consoleLog.log.warn(message);
}

/** Print the refusal and end the run with 1; the caller stops on the `false`. */
function refuse(code: ErrorCode, message: string, shown = message): false {
  consoleLog.intro('PostHog Wizard');
  consoleLog.log.error(shown);
  emitWizardError({ code, message });
  endWith(1);
  return false;
}

/** Whether the command line asked for discovery only: the run stops once its project selection is built. */
export function wantsDiscoveryOnly(options: Record<string, unknown>): boolean {
  return options.discoveryOnly === true;
}

/** The line the discovery result is printed on, for a caller that reads the output: `phw-discovery: <one line of JSON>`. */
export const DISCOVERY_LINE_PREFIX = 'phw-discovery: ';

/**
 * Hand the discovery result to the caller: saved as JSON to `--discovery-out`, else printed on
 * one `phw-discovery:` line, apart from the log lines around it. The file is
 * written as the test discovery report is, through no link below the repo.
 */
export function writeDiscoveryResult(
  result: DiscoveryResult,
  options: Record<string, unknown>,
  installDir: string,
  /** The repo discovery walked, which can hold the file without holding the install dir. */
  rootDir: string,
): void {
  const out = [options.discoveryOut].flat().at(-1);
  if (typeof out !== 'string' || out === '') {
    process.stdout.write(`${DISCOVERY_LINE_PREFIX}${JSON.stringify(result)}\n`);
    return;
  }
  const file = path.resolve(out);
  saveDiscoveryReport(
    file,
    `${JSON.stringify(result, null, 2)}\n`,
    [process.cwd(), installDir, rootDir],
    '--discovery-out',
  );
  process.stdout.write(`Saved the discovery result to ${file}\n`);
}

/** Run `config` in the headless host, for CI (`runWizardCI`) and headless (`runWizardHeadless`) runs. */
export function runNonInteractive(
  config: ProgramConfig,
  options: Record<string, unknown>,
  mode: NonInteractiveMode,
): void {
  if (wantsDiscoveryTest(options)) return runDiscoveryTest(config, options);
  if (!validateNonInteractiveOptions(options, mode)) return;
  warnOnUnexpectedKeyPrefix(options.apiKey as string | undefined);
  configureLogFileFromEnvironment();

  const env = readEnvironment();
  const installDir = path.resolve(options.installDir as string);
  // One project per run: a repeated flag keeps the last one, as yargs reads a repeated string.
  const project = [options.project].flat().at(-1) as string | undefined;
  withSignals(async (signal) => {
    const { runHeadless } = await import('@headless');
    return runHeadless(config, {
      mode,
      session: {
        debug: options.debug as boolean | undefined,
        installDir,
        ci: true,
        localDev: options.localDev as boolean | undefined,
        localMcp: options.localMcp as boolean | undefined,
        localPosthog: options.localPosthog as boolean | undefined,
        apiKey: (options.apiKey as string) ?? readApiKeyFromEnv() ?? undefined,
        projectId: options.projectId as string | undefined,
        baseUrl: options.baseUrl as string | undefined,
        benchmark: options.benchmark as boolean | undefined,
        yaraReport: options.yaraReport as boolean | undefined,
        noTelemetry: resolveNoTelemetry(options),
        harness: options.harness as Harness | undefined,
        sequence: options.sequence as Sequence | undefined,
        model: options.model as string | undefined,
        captureAio: options.captureAio as boolean | undefined,
        ...env,
        // After the spread: yargs already resolves flag-over-env for --region,
        // so the parsed value must win over the raw env bag.
        region: (options.region ?? env.region) as CloudRegion | undefined,
      },
      taskStreamLog: options.taskStreamLog as string | undefined,
      project,
      runId:
        (options.runId as string | undefined) ??
        runtimeEnv('POSTHOG_WIZARD_RUN_ID'),
      ...(wantsDiscoveryOnly(options) && {
        discoveryOnly: (result: DiscoveryResult, rootDir: string) =>
          writeDiscoveryResult(result, options, installDir, rootDir),
      }),
      signal,
    });
  });
}
