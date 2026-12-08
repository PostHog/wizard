import { IS_HOG_ARCHIVE } from '@env';
import { telemetryOptedOut } from '@shared/telemetry-opt-out';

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
 * Whether this run has no Claude Code: the hog archive leaves out the Claude
 * Agent SDK, and a launcher runs that archive. Such a run uses the pi harness
 * only, and code that needs the SDK sends the person to `npx` instead.
 */
export function withoutClaudeCode(): boolean {
  return IS_HOG_ARCHIVE || launcher !== undefined;
}

/**
 * The command that opens the MCP tutorial, which runs on Claude Code. It keeps
 * this run's telemetry opt-out, which a new process would not otherwise see.
 */
export function mcpTutorialCommandLine(): string {
  const command = withoutClaudeCode()
    ? 'npx @posthog/wizard@latest mcp tutorial'
    : `${wizardCommand()} mcp tutorial`;
  return telemetryOptedOut() ? `${command} --no-telemetry` : command;
}
