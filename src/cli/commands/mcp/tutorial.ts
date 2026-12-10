import type { Arguments } from 'yargs';
import { consoleLog } from '@shared/console-log';
import { ErrorCodes, emitWizardError } from '@shared/errors';
import { Tool } from '@tools';
import { endWith, exitWith, underSignals } from '@cli/runners';
import { mcpTutorialCommandLine, withoutClaudeCode } from '@shared/launcher';
import type { Command } from '../command';
import { resolveNoTelemetry } from '../../runners/resolve-no-telemetry';

export const mcpTutorialCommand: Command = {
  name: 'tutorial',
  description: 'Try the PostHog MCP with your agent (no install needed)',
  options: {
    local: {
      default: false,
      describe:
        'Point the tutorial at the local MCP server (http://localhost:8787)',
      type: 'boolean',
    },
  },
  handler: runMcpTutorial,
};

function runMcpTutorial(argv: Arguments): void {
  // The tutorial streams through the Claude Agent SDK, which the hog archive leaves out.
  if (withoutClaudeCode()) {
    consoleLog.log.error(
      "The MCP tutorial runs on Claude Code, which this copy of Wizard doesn't include. Run it with:\n" +
        `  ${mcpTutorialCommandLine(resolveNoTelemetry(argv))}` +
        (argv.baseUrl ? '\nAdd the same --base-url you passed here.' : ''),
    );
    emitWizardError({
      code: ErrorCodes.CliNeedsClaudeCode,
      message: "The MCP tutorial can't run without Claude Code.",
    });
    endWith(1);
  }

  exitWith(async () => {
    try {
      const { runTuiTool } = await import('@tui');
      return await underSignals((signal) =>
        runTuiTool(Tool.McpTutorial, {
          session: {
            debug: argv.debug as boolean | undefined,
            localMcp: argv.local as boolean | undefined,
            baseUrl: argv.baseUrl as string | undefined,
            noTelemetry: resolveNoTelemetry(argv),
          },
          signal,
        }),
      );
    } catch (err) {
      // TUI unavailable — the tutorial has no headless fallback.
      consoleLog.log.error(
        `The MCP tutorial requires an interactive terminal. ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      emitWizardError({
        code: ErrorCodes.CliInteractiveRequired,
        message: 'The MCP tutorial requires an interactive terminal.',
      });
      return 1;
    }
  });
}
