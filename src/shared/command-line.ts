/**
 * The command line this run parses, without the program and script. A program
 * that runs the Wizard in its own process passes its own arguments, so
 * `process.argv` holds that program's command line, not the Wizard's.
 */
let args: readonly string[] | undefined;

export function setCommandLine(next: readonly string[]): void {
  args = next;
}

export function commandLine(): readonly string[] {
  return args ?? process.argv.slice(2);
}
