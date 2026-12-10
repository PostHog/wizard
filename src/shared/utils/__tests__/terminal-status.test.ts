import type { MockInstance } from 'vitest';
import { formatStatusReport, ttyStatusTerminal } from '@utils/terminal-status';

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
const fromB64 = (text: string) => Buffer.from(text, 'base64').toString('utf8');
const field = (sequence: string, key: string) =>
  sequence
    .slice('\x1b]7501;'.length, -2)
    .split(':')
    .find((pair) => pair.startsWith(`${key}=`))
    ?.slice(key.length + 1);

describe('formatStatusReport', () => {
  it('writes the pairs between OSC 7501 and ST, and only the ones the state gives a meaning', () => {
    expect(
      formatStatusReport({
        state: 'blocked',
        kind: 'question',
        progress: 40,
        app: 'posthog-wizard',
        msg: 'Which project?',
      }),
    ).toBe(
      `\x1b]7501;state=blocked:kind=question:progress=40:app=posthog-wizard:msg=${b64(
        'Which project?',
      )}\x1b\\`,
    );
    expect(
      formatStatusReport({ state: 'done', kind: 'auth', progress: 100 }),
    ).toBe('\x1b]7501;state=done\x1b\\');
    expect(formatStatusReport({ state: 'clear', id: 'tasks' })).toBe(
      '\x1b]7501;state=clear:id=tasks\x1b\\',
    );
  });

  it('sends text as one line with no control characters', () => {
    const sequence = formatStatusReport({
      state: 'error',
      msg: 'Line one\nline\ttwo\x1b[31m\x07\x1b]2;x\x1b\\ end\u009c',
    }) as string;
    expect(sequence.slice('\x1b]7501;'.length, -2)).not.toMatch(
      // eslint-disable-next-line no-control-regex
      /[\x00-\x1f\x7f-\x9f]/,
    );
    expect(fromB64(field(sequence, 'msg') as string)).toBe(
      'Line one line two ]2;x \\ end',
    );
  });

  it('shortens text past the byte limit on a character boundary', () => {
    const sequence = formatStatusReport({
      state: 'working',
      title: 'é'.repeat(200),
    }) as string;
    const title = fromB64(field(sequence, 'title') as string);
    expect(Buffer.byteLength(title)).toBeLessThanOrEqual(192);
    expect(title.endsWith('é…')).toBe(true);
  });
});

describe('ttyStatusTerminal', () => {
  let write: MockInstance<typeof process.stderr.write>;
  const isTTY = process.stderr.isTTY;
  const setTTY = (value: boolean) =>
    Object.defineProperty(process.stderr, 'isTTY', {
      value,
      configurable: true,
    });

  beforeEach(() => {
    write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  });

  afterEach(() => {
    write.mockRestore();
    setTTY(isTTY);
  });

  it('writes to stderr only when it is a TTY', () => {
    setTTY(false);
    ttyStatusTerminal.report({ state: 'idle' });
    ttyStatusTerminal.setTitle('PostHog Wizard');
    expect(write).not.toHaveBeenCalled();
    setTTY(true);
    ttyStatusTerminal.report({ state: 'idle' });
    expect(write).toHaveBeenCalledWith('\x1b]7501;state=idle\x1b\\');
  });

  it('resets the window title before popping the saved one', () => {
    setTTY(true);
    ttyStatusTerminal.restoreTitle();
    expect(write).toHaveBeenCalledWith('\x1b]2;\x1b\\\x1b[23;2t');
  });
});
