/**
 * The command line this run parses, without the program and script. A program
 * that runs the Wizard in its own process passes its own arguments, so
 * `process.argv` holds that program's command line, not the Wizard's.
 */
let args: readonly string[] | undefined;
let flagOptions: ReadonlySet<string> = new Set();

/**
 * `flags` names every option that takes no value, such as `debug`. Any other
 * option is read as taking the word after it, so an unknown option's value,
 * which can be a path or a key, is never taken for the command word.
 */
export function setCommandLine(
  next: readonly string[],
  flags: Iterable<string> = [],
): void {
  args = next;
  flagOptions = new Set(flags);
}

export function commandLine(): readonly string[] {
  return args ?? process.argv.slice(2);
}

/** The first argument that is neither an option nor an option's value, such as `audit` in `--region eu audit`. */
export function commandWord(): string | undefined {
  const line = commandLine();
  for (let i = 0; i < line.length; i++) {
    const arg = line[i];
    if (!arg.startsWith('-')) return arg;
    if (arg.includes('=')) continue;

    const name = arg.replace(/^-+/, '').replace(/^no-/, '');
    const next = line[i + 1];
    const explicitBoolean = next === 'true' || next === 'false';
    if (!flagOptions.has(name) || explicitBoolean) i++;
  }
  return undefined;
}
