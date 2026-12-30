import { runtimeEnv } from '@env';

/** `TERM_PROGRAM` values reported by name; the variable can hold any text, so nothing else is. */
const TERM_PROGRAMS: Readonly<Record<string, string>> = {
  Apple_Terminal: 'apple-terminal',
  'iTerm.app': 'iterm2',
  vscode: 'vscode',
  WarpTerminal: 'warp',
  ghostty: 'ghostty',
  WezTerm: 'wezterm',
  Hyper: 'hyper',
  tmux: 'tmux',
};

/** The terminal the Wizard draws in, from a fixed list of names: `other` when it names one not listed, `unknown` when nothing does. */
export function terminalName(): string {
  const program = runtimeEnv('TERM_PROGRAM');
  if (program) {
    return Object.hasOwn(TERM_PROGRAMS, program)
      ? TERM_PROGRAMS[program]
      : 'other';
  }
  if (runtimeEnv('TERMINAL_EMULATOR') === 'JetBrains-JediTerm')
    return 'jetbrains';
  const term = runtimeEnv('TERM');
  if (term === 'xterm-kitty') return 'kitty';
  if (term === 'alacritty') return 'alacritty';
  if (runtimeEnv('ConEmuTask')) return 'conemu';
  if (runtimeEnv('WT_SESSION')) return 'windows-terminal';
  return 'unknown';
}
