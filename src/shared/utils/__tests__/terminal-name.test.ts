import { terminalName } from '@utils/terminal-name';

const KEYS = [
  'TERM_PROGRAM',
  'TERMINAL_EMULATOR',
  'TERM',
  'ConEmuTask',
  'WT_SESSION',
];

describe('terminalName', () => {
  beforeEach(() => {
    for (const key of KEYS) vi.stubEnv(key, '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    [{ TERM_PROGRAM: 'iTerm.app', TERM: 'xterm-256color' }, 'iterm2'],
    // VS Code started from Windows Terminal inherits WT_SESSION.
    [{ TERM_PROGRAM: 'vscode', WT_SESSION: 'a-guid' }, 'vscode'],
    [{ WT_SESSION: 'a-guid' }, 'windows-terminal'],
    [{ TERMINAL_EMULATOR: 'JetBrains-JediTerm' }, 'jetbrains'],
    [{ TERM: 'xterm-kitty' }, 'kitty'],
    [{ TERM: 'xterm-256color' }, 'unknown'],
  ])('names %o as %s', (env, name) => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    expect(terminalName()).toBe(name);
  });

  it.each(['/home/someone/my-terminal', 'constructor'])(
    'never reports the text of a TERM_PROGRAM it does not list: %s',
    (value) => {
      vi.stubEnv('TERM_PROGRAM', value);
      expect(terminalName()).toBe('other');
    },
  );
});
