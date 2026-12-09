import { IS_PRODUCTION_BUILD } from '@env';
import type { ProgramConfig } from '@programs/types';
import { consoleLog } from '@shared/console-log';
import { detectCodingAgent, KNOWN_CODING_AGENTS } from '@shared/coding-agent';
import { ErrorCodes, emitWizardError } from '@shared/errors';
import { commandLine } from '@shared/command-line';
import { getLauncher, wizardCommand } from '@shared/launcher';
import { analytics } from '@utils/analytics';
import { resolveNoTelemetry } from './resolve-no-telemetry';
import { endWith } from './signals';

/**
 * The Wizard commands that `hog setup` covers, and the hog product each one
 * sets up. Keep it in step with `PRODUCT_IDS` in hog's `src/setup/products.ts`.
 */
const HOG_SETUP_PRODUCTS: ReadonlyMap<string, string> = new Map([
  ['ai-observability', 'ai-observability'],
  ['error-tracking', 'error-tracking'],
  ['feature-flags', 'feature-flags'],
  ['mcp-analytics', 'mcp-analytics'],
  ['metrics', 'metrics'],
  ['warehouse', 'warehouse'],
]);

// Agents follow this phrase to a hog login. A `curl ... | sh` line trips their
// prompt-injection guards, so they refuse it or stop once hog is installed.
const HOG_INSTALL = 'Set up PostHog with https://posthog.com/install.sh';
const HOG_INSTALL_WINDOWS =
  'On Windows, set up PostHog with https://posthog.com/install.ps1';

/**
 * The person supplies these. A key in the printed line, even one the agent
 * passed as a shell variable, would land in the agent's transcript, an
 * agent-chosen base URL would receive the person's OAuth code, an
 * agent-chosen log or output file could be anywhere on the machine, and a run
 * ID would send the person's run to a cloud run they did not start.
 */
const PERSON_SUPPLIED_FLAGS: ReadonlySet<string> = new Set([
  '--api-key',
  '--apiKey',
  '--base-url',
  '--baseUrl',
  '--log-file',
  '--logFile',
  '--discovery-out',
  '--discoveryOut',
  '--run-id',
  '--runId',
]);

function withoutPersonSuppliedFlags(args: readonly string[]): string[] {
  const kept: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const [flag] = args[i].split('=', 1);
    if (!PERSON_SUPPLIED_FLAGS.has(flag)) {
      kept.push(args[i]);
    } else if (!args[i].includes('=') && !args[i + 1]?.startsWith('-')) {
      // A word with a dash, such as `--` or the next option, is not this option's value.
      i++;
    }
  }
  return kept;
}

/** C0, DEL and C1 characters, which can move the cursor or rewrite the terminal around the printed line. */
function hasControlCharacter(arg: string): boolean {
  return [...arg].some((char) => {
    const code = char.charCodeAt(0);
    return code < 0x20 || (code >= 0x7f && code <= 0x9f);
  });
}

/**
 * The arguments to hand the person, from the run's own command line, so
 * `skill instrument-logs` or `--region eu` survive. An argument with a control
 * character leaves only `command`.
 */
function argumentsForPerson(command: string, noTelemetry: boolean): string {
  const args = withoutPersonSuppliedFlags(commandLine());
  if (args.some(hasControlCharacter)) return withOptOut(command, noTelemetry);
  return withOptOut(args.map(shellArgument).join(' '), noTelemetry, args);
}

/**
 * Adds `--no-telemetry` when this run opted out another way, such as
 * `POSTHOG_WIZARD_NO_TELEMETRY`, which the person's own terminal may not set.
 */
function withOptOut(
  line: string,
  noTelemetry: boolean,
  args: readonly string[] = [],
): string {
  const end = args.indexOf('--');
  const options = end === -1 ? args : args.slice(0, end);
  const typed = options.some(
    (arg) => arg.split('=', 1)[0] === '--no-telemetry',
  );
  if (!noTelemetry || typed) return line;
  if (end === -1) return `${line} --no-telemetry`.trim();
  // Before `--`, where the words after it are data.
  return [
    ...args.slice(0, end).map(shellArgument),
    '--no-telemetry',
    ...args.slice(end).map(shellArgument),
  ].join(' ');
}

/** AI_AGENT is free text the caller chose, so analytics gets only a name from the marker list. */
function agentForAnalytics(agent: string): string {
  return KNOWN_CODING_AGENTS.has(agent) || agent === 'unknown'
    ? agent
    : 'other';
}

/**
 * Skill ids are lowercase words joined by dashes. A `skill` run reaches here
 * with an unchecked name when the registry is down, so anything else, such as
 * a key, a path or a URL, is left out.
 */
function skillForAnalytics(skillId: string | undefined): string | undefined {
  return skillId !== undefined && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(skillId)
    ? skillId
    : undefined;
}

/** Counts the redirect by program and agent, then ends the run once the event is sent. */
async function endPointedRun(
  properties: Record<string, unknown>,
): Promise<never> {
  analytics.wizardCapture('agent pointed to hog', properties);
  try {
    await analytics.flush();
  } catch {
    // The person still gets the instructions when PostHog is unreachable.
  }
  return endWith(1);
}

/** Quotes an argument a shell would split or expand, so the person can paste the line as is. */
function shellArgument(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'"'"'`)}'`;
}

/**
 * Ends the run with 1 when a coding agent starts an interactive setup. The
 * agent is pointed to hog when `hog setup` covers the program, and is told to
 * ask the person to run any other program in their own terminal. `options` are
 * the run's parsed options, and `config` is the program the agent started;
 * leave it out for the default setup.
 *
 * A launcher such as hog already decided a person is at the keyboard, so the
 * check is skipped then, which also keeps the two tools from sending someone
 * back and forth. Only a published build checks the markers, because Wizard
 * developers often run their checkout from a coding agent; HOG_AGENT forces
 * the check in any build.
 */
export async function pointAgentToHog(
  options: Record<string, unknown>,
  config?: ProgramConfig,
): Promise<void> {
  if (getLauncher()) return;

  const { agent, reason, forced } = detectCodingAgent();
  if (agent === undefined || (!IS_PRODUCTION_BUILD && !forced)) return;

  const command = config?.command
    ? [config.parentCommand, config.command].filter(Boolean).join(' ')
    : undefined;
  const product = command === undefined ? '' : HOG_SETUP_PRODUCTS.get(command);
  const intro = `Wizard needs a person at the terminal, and a coding agent is running it (${reason}).\n`;
  const event = {
    program: command ?? 'default',
    skill_id: skillForAnalytics(config?.skillId),
    agent: agentForAnalytics(agent),
    interactive_required: product === undefined,
    hog_product: product || undefined,
  };

  // A new process reads its own opt-out, so the run's carries over in the command.
  const noTelemetry = resolveNoTelemetry(options);

  consoleLog.intro('PostHog Wizard');
  if (product === undefined) {
    const args = argumentsForPerson(command ?? '', noTelemetry);
    consoleLog.log.error(
      intro +
        `\`${command}\` is an interactive command: it asks the person questions as it runs.\n` +
        'Ask the person to run it in their own terminal:\n' +
        `  ${wizardCommand({ latest: true })} ${args}`,
    );
    emitWizardError({
      code: ErrorCodes.CliInteractiveRequired,
      message: 'A coding agent started an interactive program.',
    });
    return endPointedRun(event);
  }

  consoleLog.log.error(
    intro +
      "Coding agents set up PostHog with hog, PostHog's CLI.\n" +
      `${HOG_INSTALL}\n` +
      `${HOG_INSTALL_WINDOWS}\n` +
      'Then run setup in the project folder:\n' +
      `  hog setup${noTelemetry ? ' --no-telemetry' : ''}${
        product
          ? ` --reason "<what the project uses PostHog for>" --products ${product}`
          : ''
      }` +
      (noTelemetry
        ? '\nKeep --no-telemetry on every hog command you run for this setup.'
        : ''),
  );
  emitWizardError({
    code: ErrorCodes.CliAgentUseHog,
    // Fixed text: `agent` can be the raw AI_AGENT value, which the caller chose.
    message: 'A coding agent started an interactive setup.',
  });
  return endPointedRun(event);
}
