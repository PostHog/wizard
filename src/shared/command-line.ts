/**
 * The command line this run parses, without the program and script. A program
 * that runs the Wizard in its own process passes its own arguments, so
 * `process.argv` holds that program's command line, not the Wizard's.
 */
let args: readonly string[] | undefined;
let grammar: CommandGrammar = { flags: new Set(), commands: new Set() };

/** What the CLI declares, so `commandWord` can tell a command from an option's value. */
export interface CommandGrammar {
  /** Options that take no value, such as `debug`. */
  flags: ReadonlySet<string>;
  /** Every top-level command name and alias. */
  commands: ReadonlySet<string>;
}

export function setCommandLine(
  next: readonly string[],
  declared: CommandGrammar = { flags: new Set(), commands: new Set() },
): void {
  args = next;
  grammar = declared;
}

export function commandLine(): readonly string[] {
  return args ?? process.argv.slice(2);
}

/**
 * The command the run names, such as `audit` in `--region eu audit`, or
 * undefined for the default command. Only a declared command name comes back,
 * so an option value such as a key or a path never does, even after an option
 * this cannot see, like one a single command declares.
 */
export function commandWord(): string | undefined {
  const line = commandLine();
  for (let i = 0; i < line.length; i++) {
    const arg = line[i];
    if (!arg.startsWith('-')) {
      return grammar.commands.has(arg) ? arg : undefined;
    }
    if (arg.includes('=')) continue;

    const name = arg.replace(/^-+/, '').replace(/^no-/, '');
    const next = line[i + 1];
    const takesNext =
      !grammar.flags.has(name) || next === 'true' || next === 'false';
    if (takesNext && next !== undefined && !next.startsWith('-')) i++;
  }
  return undefined;
}
