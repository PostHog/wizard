/**
 * Whether this run sends PostHog nothing about itself: no analytics events,
 * exceptions or identify calls, and no run-state upload. Feature flags are
 * still evaluated, as hog evaluates them under its own opt-out.
 *
 * `runCli` sets it at the start of every run, before anything captures, so a
 * run never keeps the last run's choice.
 */
let optedOut = false;

export function setTelemetryOptOut(next: boolean): void {
  optedOut = next;
}

export function telemetryOptedOut(): boolean {
  return optedOut;
}

const OPT_OUT_ENV = ['POSTHOG_WIZARD_NO_TELEMETRY', 'DO_NOT_TRACK'] as const;
const FALSE_VALUES: ReadonlySet<string> = new Set([
  '0',
  'false',
  'no',
  'off',
  '',
]);

/**
 * Read as hog reads `HOG_NO_TELEMETRY` and `DO_NOT_TRACK`: any value but an
 * explicit "no" opts out, so an unknown value never sends data. yargs also
 * reads `POSTHOG_WIZARD_TELEMETRY=false` as `--no-telemetry`.
 */
export function envOptsOut(env: NodeJS.ProcessEnv): boolean {
  const optOut = OPT_OUT_ENV.some((name) => {
    const value = env[name];
    return value !== undefined && !FALSE_VALUES.has(value.trim().toLowerCase());
  });
  return (
    optOut || env.POSTHOG_WIZARD_TELEMETRY?.trim().toLowerCase() === 'false'
  );
}

/**
 * `--no-telemetry` or `--telemetry false` on the command line, read before
 * yargs parses it, so an error that ends the run before any command runs
 * still sends nothing. The last one wins, as in yargs, and words after `--`
 * are data.
 */
export function argsOptOut(args: readonly string[]): boolean {
  const end = args.indexOf('--');
  const options = end === -1 ? args : args.slice(0, end);
  let optOut = false;
  for (let i = 0; i < options.length; i++) {
    const [flag, value] = splitOption(options[i]);
    if (flag === '--no-telemetry') {
      optOut = value !== 'false';
    } else if (flag === '--telemetry') {
      const next = options[i + 1];
      const given =
        value ?? (next === 'true' || next === 'false' ? next : 'true');
      optOut = given === 'false';
    }
  }
  return optOut;
}

function splitOption(arg: string): [string, string | undefined] {
  const at = arg.indexOf('=');
  return at === -1 ? [arg, undefined] : [arg.slice(0, at), arg.slice(at + 1)];
}

/** The run's opt-out: the launcher's, the command line's or the environment's. */
export function runOptsOut(
  args: readonly string[],
  launcherOptOut = false,
): boolean {
  return launcherOptOut || argsOptOut(args) || envOptsOut(process.env);
}
