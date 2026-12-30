import type { ReactElement } from 'react';
import type { MockInstance } from 'vitest';
import { buildSession } from '@programs';
import { startTUI } from '@tui/start-tui';
import { analytics } from '@utils/analytics';

const calls = vi.hoisted(() => [] as string[]);

vi.mock(import('ink'), async () => {
  const ink = await vi.importActual<typeof import('ink')>('ink-actual');
  const testing = await import('ink-testing-library');
  return {
    ...ink,
    // ink-testing-library renders through this mock too, with its own streams.
    render: ((tree: ReactElement, options?: object) => (
      calls.push('render'),
      options
        ? ink.render(tree, options)
        : {
            ...testing.render(tree),
            waitUntilExit: () => new Promise<void>(() => undefined),
          }
    )) as never,
  };
});
vi.mock(import('@tui/terminal'), () => ({
  enterDarkTerminal: vi.fn(),
  releaseTerminal: vi.fn(),
}));
vi.mock('@utils/analytics.js', () => ({
  analytics: {
    capture: vi.fn(),
    wizardCapture: vi.fn(),
    setTag: vi.fn((key: string) => calls.push(`tag ${key}`)),
    shutdown: vi.fn().mockResolvedValue(undefined),
  },
  sessionProperties: vi.fn(() => ({})),
}));
vi.mock('@shared/health-checks/readiness.js', () => ({
  evaluateWizardReadiness: vi.fn(() => new Promise(() => undefined)),
  WizardReadiness: { Yes: 'yes', No: 'no' },
}));

describe('startTUI', () => {
  let stderr: MockInstance<typeof process.stderr.write>;
  let stdout: MockInstance<typeof process.stdout.write>;
  const tty = { stdin: process.stdin.isTTY, stderr: process.stderr.isTTY };
  const setTTY = (
    stream: NodeJS.ReadStream | NodeJS.WriteStream,
    value: boolean,
  ) => Object.defineProperty(stream, 'isTTY', { value, configurable: true });

  beforeEach(() => {
    setTTY(process.stdin, true);
    setTTY(process.stderr, true);
    stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  });

  afterEach(() => {
    stderr.mockRestore();
    stdout.mockRestore();
    setTTY(process.stdin, tty.stdin);
    setTTY(process.stderr, tty.stderr);
  });

  it('reports the picker on screen, then clears every record at exit', async () => {
    const tui = startTUI('0.0.0', 'posthog-doctor', () => undefined);
    tui.store.launch(buildSession({}), {}, null);
    await vi.waitFor(() =>
      expect(stderr).toHaveBeenCalledWith(
        expect.stringContaining('\x1b]7501;state=blocked:kind=question:'),
      ),
    );

    tui.unmount();

    expect(stderr).toHaveBeenLastCalledWith('\x1b]2;\x1b\\\x1b[23;2t');
    expect(stderr).toHaveBeenCalledWith('\x1b]7501;state=clear\x1b\\');
  });

  it('reports the terminal and renderer on the launch marker', () => {
    vi.stubEnv('TERM_PROGRAM', 'ghostty');
    const tui = startTUI('0.0.0', 'posthog-doctor', () => undefined);
    tui.unmount();
    vi.unstubAllEnvs();

    expect(analytics.setTag).toHaveBeenCalledWith('tui_renderer', 'ink');
    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'started',
      expect.objectContaining({
        program_id: 'posthog-doctor',
        terminal: 'ghostty',
      }),
    );
  });

  it('tags the run before the first screen renders', () => {
    calls.length = 0;
    const tui = startTUI('0.0.0', 'posthog-doctor', () => undefined);
    tui.unmount();

    expect(calls.slice(0, 3)).toEqual([
      'tag program_id',
      'tag tui_renderer',
      'render',
    ]);
  });
});
