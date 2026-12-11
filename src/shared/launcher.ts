/**
 * The program that started this run in its own process, such as hog. The
 * Wizard's own binary leaves it unset. `run` in main.ts sets it before the CLI
 * loads, so text built when a module loads already names the right command.
 * A process passes the same launcher to every run, because that text is built
 * once.
 */
export interface Launcher {
  /** The launching program, sent with every analytics event, such as `hog`. */
  name: string;
  /**
   * What a person types to start the Wizard through it, such as `hog wizard`.
   * A fixed command, never a path on this machine: hints that name it can
   * reach analytics.
   */
  command: string;
  /** The launching program's ID for this run, sent with every analytics event so its events join the Wizard's. */
  runId?: string;
}

let launcher: Launcher | undefined;

export function setLauncher(next: Launcher | undefined): void {
  launcher = next;
}

export function getLauncher(): Launcher | undefined {
  return launcher;
}

/**
 * The command that starts the Wizard, for text that tells a person to run it.
 * `latest` asks npx for the newest release; a launcher picks its own version.
 */
export function wizardCommand(options: { latest?: boolean } = {}): string {
  if (launcher) return launcher.command;
  return options.latest ? 'npx @posthog/wizard@latest' : 'npx @posthog/wizard';
}

/**
 * The command that opens the MCP tutorial. Keeps the run's telemetry opt-out,
 * which a new process would not otherwise see.
 */
export function mcpTutorialCommandLine(noTelemetry: boolean): string {
  const command = `${wizardCommand()} mcp tutorial`;
  return noTelemetry ? `${command} --no-telemetry` : command;
}
