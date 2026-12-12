/**
 * The command line this run parses, without the program and script. A program
 * that runs the Wizard in its own process passes its own arguments, so
 * `process.argv` holds that program's command line, not the Wizard's.
 */
let args: readonly string[] | undefined;
let grammar: CommandGrammar = emptyGrammar();

/** What the CLI declares, so analytics can tell a command or option name from a value. */
export interface CommandGrammar {
  /** Options that take no value, such as `debug`. */
  flags: ReadonlySet<string>;
  /** Every declared option name and alias, each command's own included. */
  options: ReadonlySet<string>;
  /** Every top-level command name and alias. */
  commands: ReadonlySet<string>;
}

function emptyGrammar(): CommandGrammar {
  return { flags: new Set(), options: new Set(), commands: new Set() };
}

export function setCommandLine(
  next: readonly string[],
  declared: CommandGrammar = emptyGrammar(),
): void {
  args = next;
  grammar = declared;
}

export function commandLine(): readonly string[] {
  return args ?? process.argv.slice(2);
}

/** The arguments before `--`; everything after it is positional data. */
function optionArgs(): readonly string[] {
  const line = commandLine();
  const end = line.indexOf('--');
  return end === -1 ? line : line.slice(0, end);
}

/**
 * The command the run names, such as `audit` in `--region eu audit`, or
 * undefined for the default command. Only a declared command name comes back,
 * so an option value such as a key or a path never does, even after an option
 * this cannot see, like one a single command declares.
 */
export function commandWord(): string | undefined {
  const line = optionArgs();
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

/**
 * The long option names the command line uses, sorted. Only a declared name
 * comes back, so text that only looks like an option, such as a value in the
 * same token or a host program's own argument, never does.
 */
export function optionNames(): string[] {
  const declared = (name: string) =>
    grammar.options.has(name) ||
    (name.startsWith('no-') && grammar.options.has(name.slice(3)));
  const names = optionArgs()
    .filter((arg) => arg.startsWith('--'))
    .map((arg) => arg.slice(2).split('=')[0])
    .filter(declared);
  return [...new Set(names)].sort();
}
