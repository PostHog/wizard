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
    ['POSTHOG_WIZARD_NO_TELEMETRY', 'false', false],
    ['POSTHOG_WIZARD_TELEMETRY', 'false', true],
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
    [['--no-telemetry=false'], false],
    [['--telemetry', 'audit'], false],
    [['--no-telemetry', '--telemetry'], false],
    [['--telemetry', '--no-telemetry'], true],
    // After `--`, words are data, even when they look like flags.
    [['skill', '--', '--no-telemetry'], false],
    [[], false],
  ])('%j opts out: %s', (args, expected) => {
    expect(argsOptOut(args)).toBe(expected);
  });
});
