import { printAbortOutro } from '@shared/console-log';
import { OutroKind } from '@shared/outro';
import { ErrorCodes, PHW_ERROR_PREFIX } from '@shared/errors';

it('prints an abort outro and its machine-readable line, and resolves at once', async () => {
  const printed: string[] = [];
  const stdout = vi
    .spyOn(console, 'log')
    .mockImplementation((line: string) => void printed.push(line));
  const stderr: string[] = [];
  const write = vi
    .spyOn(process.stderr, 'write')
    .mockImplementation((chunk) => stderr.push(String(chunk)) > 0);
  try {
    const outro = { kind: OutroKind.Error, message: 'Services are down' };
    // No screen to dismiss: the abort's exit is never held up.
    await printAbortOutro(outro, {
      code: ErrorCodes.EnvServiceOutage,
      message: outro.message,
    });
    expect(printed.some((line) => line.includes('Services are down'))).toBe(
      true,
    );
    expect(stderr.join('')).toContain(
      `${PHW_ERROR_PREFIX} {"code":"${ErrorCodes.EnvServiceOutage}"`,
    );
  } finally {
    stdout.mockRestore();
    write.mockRestore();
  }
});

it('prints a nothing-to-set-up ending without the error glyph, with its reason on the machine-readable line', async () => {
  const printed: string[] = [];
  const stdout = vi
    .spyOn(console, 'log')
    .mockImplementation((line: string) => void printed.push(line));
  const stderr: string[] = [];
  const write = vi
    .spyOn(process.stderr, 'write')
    .mockImplementation((chunk) => stderr.push(String(chunk)) > 0);
  try {
    await printAbortOutro(
      {
        kind: OutroKind.NothingToSetUp,
        message: 'Nothing to set up: PostHog is already installed',
        instruction: 'Run the wizard from an app root directory.',
        errorDetail: { reason: 'has-posthog', path: '/private/place' },
      },
      { code: ErrorCodes.DetectNothingToSetUp, message: 'unused' },
    );
    expect(printed[0]).toBe(
      '◇  Nothing to set up: PostHog is already installed',
    );
    expect(printed).toContain('│  Run the wizard from an app root directory.');
    // Only the allowlisted detail leaves the machine.
    expect(stderr.join('').trim()).toBe(
      `${PHW_ERROR_PREFIX} {"code":"PHW_DETECT_NOTHING_TO_SET_UP","message":"Nothing to set up: PostHog is already installed","detail":{"reason":"has-posthog"}}`,
    );
  } finally {
    stdout.mockRestore();
    write.mockRestore();
  }
});
