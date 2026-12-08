import { envOptsOut, telemetryOptedOut } from '@shared/telemetry-opt-out';

/**
 * Whether the run sends no telemetry: `--no-telemetry` (yargs negation turns
 * it into `telemetry: false`), `POSTHOG_WIZARD_NO_TELEMETRY`, `DO_NOT_TRACK`,
 * or the launcher's opt-out, which `runCli` already applied.
 */
export function resolveNoTelemetry(options: Record<string, unknown>): boolean {
  return (
    options.telemetry === false ||
    telemetryOptedOut() ||
    envOptsOut(process.env)
  );
}
