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
  it('writes the pairs between OSC 7501 and ST', () => {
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
  });

  it('drops kind and progress where the state gives them no meaning', () => {
    expect(
      formatStatusReport({ state: 'done', kind: 'auth', progress: 100 }),
    ).toBe('\x1b]7501;state=done\x1b\\');
  });

  it('writes a clear with only its id', () => {
    expect(formatStatusReport({ state: 'clear', id: 'tasks' })).toBe(
      '\x1b]7501;state=clear:id=tasks\x1b\\',
    );
  });

  it('refuses an id or app outside the grammar', () => {
    expect(formatStatusReport({ state: 'working', id: 'a:b' })).toBeNull();
    expect(
      formatStatusReport({ state: 'working', id: 'x'.repeat(33) }),
    ).toBeNull();
    expect(formatStatusReport({ state: 'working', app: 'my app' })).toBeNull();
  });

  it('sends text as one line with no control characters', () => {
    const sequence = formatStatusReport({
      state: 'error',
      msg: 'Line one\nline\ttwo\x1b[31m',
    }) as string;
    expect(fromB64(field(sequence, 'msg') as string)).toBe('Line one line two');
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

  it('writes reports to stderr on a TTY', () => {
    setTTY(true);
    ttyStatusTerminal.report({ state: 'idle' });
    expect(write).toHaveBeenCalledWith('\x1b]7501;state=idle\x1b\\');
  });

  it('sets, saves and restores the window title', () => {
    setTTY(true);
    ttyStatusTerminal.saveTitle();
    ttyStatusTerminal.setTitle('PostHog\nWizard\x07');
    ttyStatusTerminal.restoreTitle();
    expect(write.mock.calls.map(([s]) => s)).toEqual([
      '\x1b[22;2t',
      '\x1b]2;PostHog Wizard\x1b\\',
      '\x1b[23;2t',
    ]);
  });

  it('writes nothing when stderr is not a TTY', () => {
    setTTY(false);
    ttyStatusTerminal.report({ state: 'idle' });
    ttyStatusTerminal.setTitle('PostHog Wizard');
    expect(write).not.toHaveBeenCalled();
  });
});
