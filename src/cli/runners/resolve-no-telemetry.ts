import {
  envOptsOut,
  noTelemetryOptionOptsOut,
  telemetryOptedOut,
} from '@shared/telemetry-opt-out';

/**
 * Whether the run sends no telemetry: `--no-telemetry` (yargs negation turns
 * it into `telemetry: false`), the hidden `--noTelemetry` option,
 * `POSTHOG_WIZARD_NO_TELEMETRY`, `DO_NOT_TRACK`, or the opt-out `bin.ts`
 * already applied.
 */
export function resolveNoTelemetry(options: Record<string, unknown>): boolean {
  return (
    options.telemetry === false ||
    noTelemetryOptionOptsOut(options['no-telemetry']) ||
    telemetryOptedOut() ||
    envOptsOut(process.env)
  );
}
