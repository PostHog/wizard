import { createElement, type ReactElement } from 'react';
import type { MockInstance } from 'vitest';
import type { RenderOptions } from 'ink';
import { buildSession } from '@programs';
import { startTUI } from '@tui/start-tui';
import { osc8Hyperlink } from '@tui/primitives/link-helpers';
import { analytics } from '@utils/analytics';
import { Text } from '@tui/primitives/Text';
import { render as renderFrame } from 'ink-testing-library';

const calls = vi.hoisted(() => [] as string[]);
const renderStreams = vi.hoisted(
  () => [] as { stdout?: NodeJS.WriteStream; stderr?: NodeJS.WriteStream }[],
);

vi.mock(import('ink'), async () => {
  const ink = await vi.importActual<typeof import('ink')>('ink-actual');
  const testing = await import('ink-testing-library');
  return {
    ...ink,
    // ink-testing-library renders through this mock too, with its own streams.
    render: ((tree: ReactElement, options?: RenderOptions) => (
      calls.push('render'),
      options?.stdin
        ? ink.render(tree, options)
        : (renderStreams.push({
            stdout: options?.stdout,
            stderr: options?.stderr,
          }),
          {
            ...testing.render(tree),
            waitUntilExit: () => new Promise<void>(() => undefined),
          })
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

  it.each([
    ['clipboard write', '\x1b]52;c;cGF5bG9hZA==\x07', '', ''],
    ['window title', '\x1b]0;title\x1b\\', '', ''],
    ['stray bell and C1', '\x07\x9d52;c\x07', '', ''],
    ['cursor moves inside a title', '\x1b]0;x\x1b[2J\x1b[Hfake\x07', '', ''],
    ['reset inside a title', '\x1b]0;x\x1bc\x07', '', ''],
    ['escaped ESC inside a title', '\x1b]0;x\x1b\x1b[2J\x07', '', ''],
    [
      'escaped string terminator inside a title',
      '\x1b]0;x\x1b\x1b\\\x1b[2J\x1b[Hfake\x07',
      '',
      '',
    ],
    ['title across a newline', '\x1b]0;\x1b[2J\nx\x07', '', ''],
    ['C1 title with a cursor move', '\x9d0;x\x1b[2J\x07', '', ''],
    ['alternate screen exit inside DCS', '\x1bP\x1b[?1049l\x1b\\', '', ''],
    ['bidi override', '\u202e', '', ''],
    [
      'model link',
      '\x1b]8;;https://x.test\x07x\x1b]8;;\x07',
      'x\x1b]8;;\x07',
      'x',
    ],
    ['forged link id', '\x1b]8;id=forged;https://x.test\x07x', 'x', 'x'],
    [
      'wizard link',
      osc8Hyperlink('https://x.test', 'x'),
      osc8Hyperlink('https://x.test', 'x'),
      'x',
    ],
    ['plain text', 'notes.md', 'notes.md', 'notes.md'],
  ])(
    'reports the picker on screen, then clears every record at exit, keeping only styling and its own sequences: %s',
    async (_name, injected, onScreen, atExit) => {
      const log = vi.spyOn(console, 'log').mockReturnValue(undefined);
      const error = vi.spyOn(console, 'error').mockReturnValue(undefined);
      const shown = renderFrame(
        createElement(Text, null, `\x1b[31mshown${injected}\x1b[0m`),
      ).lastFrame();
      const tui = startTUI('0.0.0', 'posthog-doctor', () => undefined);
      const { log: logNow, error: errorNow } = console;
      logNow(`log${injected}`);
      errorNow(`error${injected}`);
      tui.store.launch(buildSession({}), {}, null);
      renderStreams
        .at(-1)
        ?.stdout?.write(`\x1b[2K\x1b[1A\x1b[31m${injected}\x1b[0m`);
      renderStreams.at(-1)?.stderr?.write(`\x1b[31m${injected}\x1b[0m`);
      tui.store.setEmailMigrationReport(`report${injected}`);
      await vi.waitFor(() =>
        expect(stderr).toHaveBeenCalledWith(
          expect.stringContaining('\x1b]7501;state=blocked:kind=question:'),
        ),
      );

      tui.unmount();

      expect(stderr).toHaveBeenLastCalledWith('\x1b]2;\x1b\\\x1b[23;2t');
      expect(stderr).toHaveBeenCalledWith('\x1b]7501;state=clear\x1b\\');
      expect(stderr).toHaveBeenCalledWith(`\x1b[31m${atExit}\x1b[0m`);
      expect(stdout).toHaveBeenCalledWith(
        `\x1b[2K\x1b[1A\x1b[31m${onScreen}\x1b[0m`,
      );
      expect(stdout).toHaveBeenLastCalledWith(
        expect.stringContaining(`\x1b[0m report${atExit}\n`),
      );
      expect(shown).toContain('\x1b[31mshown');
      for (const control of [
        '\x1b[2J',
        '\x1b[H',
        '\x1bc',
        '\x1b]0',
        '\x1b]52',
      ]) {
        expect(shown).not.toContain(control);
      }
      expect(log).toHaveBeenCalledWith('%s', `log${atExit}`);
      expect(error).toHaveBeenCalledWith('%s', `error${atExit}`);
      expect(console).toHaveProperty('log', log);
      log.mockRestore();
      error.mockRestore();
    },
  );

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
