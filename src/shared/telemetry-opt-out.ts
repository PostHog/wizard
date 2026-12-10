/**
 * Whether this run sends PostHog nothing about itself: no analytics events,
 * exceptions or identify calls, no feature flag request and no run-state
 * upload. Every feature flag reads as its default.
 *
 * `run` in `main.ts` sets it before it loads the CLI, so nothing that module
 * graph captures while it loads is sent either.
 */
let optedOut = false;

export function setTelemetryOptOut(next: boolean): void {
  optedOut = next;
}

export function telemetryOptedOut(): boolean {
  return optedOut;
}

const FALSE_VALUES: ReadonlySet<string> = new Set([
  '0',
  'false',
  'no',
  'off',
  '',
]);

/**
 * `DO_NOT_TRACK` is read as hog reads it: any value but an explicit "no" opts
 * out. `POSTHOG_WIZARD_NO_TELEMETRY` keeps its own reading, where only `0` and
 * `false` keep telemetry on, so a setting such as `off` that opted out still
 * does. yargs reads `POSTHOG_WIZARD_TELEMETRY` as `--telemetry`, and any value
 * but `true` turns it off.
 */
export function envOptsOut(env: NodeJS.ProcessEnv): boolean {
  const doNotTrack = env.DO_NOT_TRACK;
  const wizardOptOut = env.POSTHOG_WIZARD_NO_TELEMETRY;
  const telemetry = env.POSTHOG_WIZARD_TELEMETRY;
  return (
    (doNotTrack !== undefined &&
      !FALSE_VALUES.has(doNotTrack.trim().toLowerCase())) ||
    (!!wizardOptOut && !['0', 'false'].includes(wizardOptOut.toLowerCase())) ||
    (telemetry !== undefined && telemetry !== 'true')
  );
}

/**
 * A value of the hidden `--noTelemetry` option, which yargs also fills from
 * `POSTHOG_WIZARD_NO_TELEMETRY`. Read as that variable is: only `0` and
 * `false` keep telemetry on. The bare flag, an empty value, opts out, so the
 * CLI drops an empty variable before yargs reads it.
 */
export function noTelemetryOptionOptsOut(value: unknown): boolean {
  if (typeof value !== 'string') return value === true;
  return !['0', 'false'].includes(value.toLowerCase());
}

/**
 * The opt-out on the command line, read before yargs parses it, so a failure
 * before any command runs still sends nothing. It reads at least every form
 * yargs turns off: `--no-telemetry` with any value, and `--telemetry=` with
 * anything but `true`. `--telemetry false` opts out too. The last one wins,
 * as in yargs, and words after `--` are data. `--noTelemetry` is a separate
 * option, so its last value opts out on its own.
 */
export function argsOptOut(args: readonly string[]): boolean {
  const end = args.indexOf('--');
  const options = end === -1 ? args : args.slice(0, end);
  let telemetryOff = false;
  let noTelemetry = false;
  for (let i = 0; i < options.length; i++) {
    const [flag, value] = splitOption(options[i]);
    if (flag === '--no-telemetry') {
      telemetryOff = true;
    } else if (flag === '--telemetry') {
      telemetryOff =
        value === undefined ? options[i + 1] === 'false' : value !== 'true';
    } else if (flag === '--noTelemetry') {
      // yargs takes the next word as the value when the flag has none.
      const next = options[i + 1];
      const given =
        value ?? (next !== undefined && !next.startsWith('-') ? next : '');
      noTelemetry = noTelemetryOptionOptsOut(given);
    }
  }
  return telemetryOff || noTelemetry;
}

function splitOption(arg: string): [string, string | undefined] {
  const at = arg.indexOf('=');
  return at === -1 ? [arg, undefined] : [arg.slice(0, at), arg.slice(at + 1)];
}

/** The run's opt-out: the command line's or the environment's. */
export function runOptsOut(args: readonly string[]): boolean {
  return argsOptOut(args) || envOptsOut(process.env);
}
