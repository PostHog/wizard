import { argsOptOut, envOptsOut } from '@shared/telemetry-opt-out';

describe('envOptsOut', () => {
  // As hog reads DO_NOT_TRACK: only an explicit "no" keeps telemetry on.
  test.each([
    ['DO_NOT_TRACK', '1', true],
    ['DO_NOT_TRACK', 'true', true],
    ['DO_NOT_TRACK', 'yes please', true],
    ['DO_NOT_TRACK', ' TRUE ', true],
    ['DO_NOT_TRACK', '0', false],
    ['DO_NOT_TRACK', 'false', false],
    ['DO_NOT_TRACK', ' Off ', false],
    ['DO_NOT_TRACK', 'no', false],
    ['DO_NOT_TRACK', '', false],
    ['POSTHOG_WIZARD_NO_TELEMETRY', '1', true],
    // The Wizard's own variable keeps its reading: only 0 and false keep telemetry on.
    ['POSTHOG_WIZARD_NO_TELEMETRY', 'off', true],
    ['POSTHOG_WIZARD_NO_TELEMETRY', 'no', true],
    ['POSTHOG_WIZARD_NO_TELEMETRY', 'FALSE', false],
    ['POSTHOG_WIZARD_NO_TELEMETRY', '', false],
    ['POSTHOG_WIZARD_TELEMETRY', 'false', true],
    ['POSTHOG_WIZARD_TELEMETRY', '0', true],
    ['POSTHOG_WIZARD_TELEMETRY', '', true],
    ['POSTHOG_WIZARD_TELEMETRY', 'true', false],
  ])('%s=%j opts out: %s', (name, value, expected) => {
    expect(envOptsOut({ [name]: value })).toBe(expected);
  });

  test('opts out when either variable does', () => {
    expect(
      envOptsOut({ POSTHOG_WIZARD_NO_TELEMETRY: '0', DO_NOT_TRACK: '1' }),
    ).toBe(true);
    expect(envOptsOut({})).toBe(false);
  });
});

describe('argsOptOut', () => {
  test.each([
    [['--no-telemetry'], true],
    [['audit', '--no-telemetry'], true],
    [['--telemetry=false'], true],
    [['--telemetry', 'false', 'audit'], true],
    // yargs turns telemetry off for any value but `true`.
    [['--telemetry=0'], true],
    [['--telemetry=yes'], true],
    [['--telemetry=true'], false],
    // yargs reads a value here differently by form, so any one opts out.
    [['--no-telemetry=false'], true],
    [['--telemetry', 'audit'], false],
    [['--no-telemetry', '--telemetry'], false],
    [['--telemetry', '--no-telemetry'], true],
    // The hidden option's spelling: only `0` and `false` keep telemetry on.
    [['--noTelemetry'], true],
    [['--noTelemetry=1'], true],
    [['--noTelemetry', 'yes'], true],
    [['--noTelemetry=false'], false],
    [['--noTelemetry', '0'], false],
    [['--no-telemetry', '--noTelemetry=0'], true],
    // After `--`, words are data, even when they look like flags.
    [['skill', '--', '--no-telemetry'], false],
    [[], false],
  ])('%j opts out: %s', (args, expected) => {
    expect(argsOptOut(args)).toBe(expected);
  });
});
