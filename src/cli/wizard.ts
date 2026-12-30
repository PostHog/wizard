import yargs from 'yargs';
import type { Argv } from 'yargs';
import { IS_PRODUCTION_BUILD } from '@env';
import { Sequence } from '@shared/constants';
import { regionOption } from '@shared/headless-mode';
import {
  initLocalDev,
  localDevFromArgv,
  localMcpSkillsNotice,
} from '@shared/local-dev';
import {
  initContextMillVersion,
  parseContextMillVersion,
} from '@shared/context-mill-version';
import { initTuiRenderer, TUI_RENDERERS } from '@shared/tui-renderer';
import { configureLogFile } from '@utils/debug';
import { setTelemetryOptOut } from '@shared/telemetry-opt-out';
import { resolveNoTelemetry } from './runners/resolve-no-telemetry';
import { getLauncher, wizardCommand } from '@shared/launcher';
import { VERSION } from '@shared/version';
import { commandKeys, toCommandModule, type Command } from './commands/command';
import type { CommandGrammar } from '@shared/command-line';
import { endWith, RunEnded } from './runners/signals';
import { ErrorCodes } from '@shared/errors';
import { emitWizardError } from '@shared/errors';

/**
 * Global yargs options applied to every command. These are read from the
 * `POSTHOG_WIZARD` env prefix as well as flags.
 *
 * Options with `hidden: true` are "internal modes" — they don't show up in
 * `--help` but are still accepted on every command. The `--local-*` flags live
 * in the constructor's `!IS_PRODUCTION_BUILD` block instead, so published
 * builds reject them; see `docs/local-dev.md`.
 */
export const GLOBAL_OPTIONS = {
  debug: {
    default: false,
    describe: 'Enable verbose logging\nenv: POSTHOG_WIZARD_DEBUG',
    type: 'boolean' as const,
  },
  'log-file': {
    describe:
      'Write the debug log to this file (default: posthog-wizard.log in the temp dir)\nenv: POSTHOG_WIZARD_LOG_FILE',
    type: 'string' as const,
  },
  telemetry: {
    default: true,
    describe:
      'Send usage analytics, errors and run state to PostHog, and request feature flags. Pass --no-telemetry to do none of it\nenv: POSTHOG_WIZARD_NO_TELEMETRY, DO_NOT_TRACK',
    type: 'boolean' as const,
  },
  // yargs reads POSTHOG_WIZARD_NO_TELEMETRY and --noTelemetry as this option; resolveNoTelemetry honors both.
  'no-telemetry': {
    describe: 'Read from POSTHOG_WIZARD_NO_TELEMETRY; see --telemetry',
    type: 'string' as const,
    hidden: true,
  },
  'api-key': {
    describe:
      'PostHog personal API key (phx_xxx) for authentication\nenv: POSTHOG_WIZARD_API_KEY',
    type: 'string' as const,
  },
  'project-id': {
    describe:
      'PostHog project ID to use (optional; when not set, uses default from API key or OAuth)\nenv: POSTHOG_WIZARD_PROJECT_ID',
    type: 'string' as const,
  },
  // Hidden: a caller's option, for runs with nobody to ask.
  project: {
    describe:
      'The project a non-interactive run works in, as a path from the workspace root (e.g. apps/web)\nenv: POSTHOG_WIZARD_PROJECT',
    type: 'string' as const,
    hidden: true,
  },
  // Hidden: a caller's mode. The run stops once its project selection is built and prints it.
  'discovery-only': {
    describe:
      'With a non-interactive run: do what the run does up to its project selection, print the selection on a `phw-discovery:` line, and exit. No agent runs and no file changes.\nenv: POSTHOG_WIZARD_DISCOVERY_ONLY',
    type: 'boolean' as const,
    hidden: true,
  },
  'discovery-out': {
    describe:
      'With --discovery-only: save the discovery result as JSON to this file instead of printing it\nenv: POSTHOG_WIZARD_DISCOVERY_OUT',
    type: 'string' as const,
    hidden: true,
  },
  // ── Internal modes ─────────────────────────────────────────────────
  // Hidden from `--help`.
  // NB: the experimental headless flag is deliberately NOT global. Supported
  // commands declare it through `headlessOption` in @shared/headless-mode.
  'base-url': {
    describe:
      'Override the PostHog base URL (e.g. http://localhost:8010), bypassing region resolution. Pins the API host, cloud URL, and OAuth server.\nenv: POSTHOG_WIZARD_BASE_URL',
    type: 'string' as const,
    hidden: true,
  },
  'run-id': {
    describe: 'Assigned cloud WizardRun UUID',
    type: 'string' as const,
    hidden: true,
  },
  'context-mill-version': {
    describe:
      'Fetch skills from this context-mill release (e.g. 1.67.0) instead of the latest\nenv: POSTHOG_WIZARD_CONTEXT_MILL_VERSION',
    type: 'string' as const,
    coerce: parseContextMillVersion,
    hidden: true,
  },
  benchmark: {
    default: false,
    describe:
      'Run in benchmark mode with per-phase token tracking\nenv: POSTHOG_WIZARD_BENCHMARK',
    type: 'boolean' as const,
    hidden: true,
  },
  'yara-report': {
    default: false,
    describe:
      'Print YARA scanner summary after the agent run\nenv: POSTHOG_WIZARD_YARA_REPORT',
    type: 'boolean' as const,
    hidden: true,
  },
};

export class Wizard {
  private cli: Argv;
  private readonly commandNames: string[] = [];
  private readonly commandOptions: string[] = [];

  private constructor(private readonly args: readonly string[]) {
    // An empty variable would read as a bare `--test-discovery`, which turns a run into a printout.
    if (process.env.POSTHOG_WIZARD_TEST_DISCOVERY === '') {
      delete process.env.POSTHOG_WIZARD_TEST_DISCOVERY;
    }
    // An empty variable would read as a bare `--noTelemetry`, which opts out; empty means unset.
    if (process.env.POSTHOG_WIZARD_NO_TELEMETRY === '') {
      delete process.env.POSTHOG_WIZARD_NO_TELEMETRY;
    }
    let cli: Argv = yargs([...args])
      .env('POSTHOG_WIZARD')
      .options(GLOBAL_OPTIONS);

    // CI mode (--ci) is only supported in dev/test. It is left undeclared in
    // published builds (NODE_ENV==='production'), so .strictOptions() rejects
    // it there as an unknown argument — exactly like any other unrecognized
    // flag. init() additionally detects it up front to print a clearer message.
    // The published-build, non-interactive path is the experimental headless
    // flag, declared per-command through `headlessOption` (see
    // @shared/headless-mode). CI needs `region` globally because the workbench
    // passes it to every command. --ci and headless stay separate so their
    // behavior can diverge.
    if (!IS_PRODUCTION_BUILD) {
      cli = cli
        .options(regionOption)
        .option('ci', {
          default: false,
          describe:
            'Enable CI mode for non-interactive execution\nenv: POSTHOG_WIZARD_CI',
          type: 'boolean',
          hidden: true,
        })
        // Runner overrides — dev/test only, same lifecycle as --ci.
        .option('sequence', {
          describe:
            "Override the runner sequence (linear | orchestrator). Wins over the program's binding.\nenv: POSTHOG_WIZARD_SEQUENCE",
          choices: Object.values(Sequence),
          type: 'string',
          hidden: true,
        })
        .option('model', {
          describe:
            'Override the agent model (gateway id, e.g. claude-sonnet-5 | openai/gpt-5.6-terra). Wins over the binding default.\nenv: POSTHOG_WIZARD_MODEL',
          type: 'string',
          hidden: true,
        })
        .option('capture-aio', {
          default: false,
          describe:
            "Capture wizard LLM calls as $ai_generation events in the authenticated project's AI Observability tab.\nenv: POSTHOG_WIZARD_CAPTURE_AIO",
          type: 'boolean',
          hidden: true,
        })
        .option('tui', {
          default: 'ink',
          describe:
            'Draw the screens with Ink or with the Go TUI from tui-go/ (needs Go). Go draws mcp add and mcp remove.\nenv: POSTHOG_WIZARD_TUI',
          choices: TUI_RENDERERS,
          type: 'string',
        })
        .option('test-discovery', {
          describe:
            'Test discovery mode: print the projects, traits and project selection a run finds before login, then exit. Pass json for JSON.',
          type: 'string',
          choices: ['', 'text', 'json'],
        })
        .option('test-discovery-decisions', {
          describe:
            'With --test-discovery and WIZARD_CI_GATEWAY_TOKEN_FILE set: also ask Decisions, which sends a summary of the repo to the gateway.',
          type: 'boolean',
        })
        .option('test-discovery-out', {
          describe:
            'With --test-discovery: save the report to this file instead of printing it. A .json path saves JSON. Repeat it to save more than one file.\nenv: POSTHOG_WIZARD_TEST_DISCOVERY_OUT',
          type: 'string',
        })
        // Rides beside the PostHog destination rather than replacing it, so a
        // logged run is the same run the backend sees.
        .option('task-stream-log', {
          describe:
            'Append every task-stream payload to a local JSONL file. Pass a path, or pass the flag alone for /tmp/posthog-wizard-task-stream.jsonl\nenv: POSTHOG_WIZARD_TASK_STREAM_LOG',
          type: 'string',
        })
        // ── Local dev targets (see docs/local-dev.md) ──────────────────
        // Not `hidden`: the build gate already keeps them from users, so
        // hiding them would only cost the dev-build help row. Deliberately not
        // named `--local`, which `wizard mcp add` already uses for something
        // unrelated.
        .option('local-dev', {
          default: false,
          describe:
            'Point context-mill, MCP, and PostHog at local dev servers\nenv: POSTHOG_WIZARD_LOCAL_DEV',
          type: 'boolean',
        })
        // No `default` on the three below — they must stay `undefined` when
        // absent for resolveLocalDev() to honour the umbrella and `--no-*`.
        .option('local-context-mill', {
          describe:
            'Fetch skills from the local context-mill server (http://localhost:8765)\nenv: POSTHOG_WIZARD_LOCAL_CONTEXT_MILL',
          type: 'boolean',
        })
        .option('local-mcp', {
          describe:
            'Use the local MCP server (http://localhost:8787/mcp). Affects MCP only — use --local-context-mill for skills.\nenv: POSTHOG_WIZARD_LOCAL_MCP',
          type: 'boolean',
        })
        .option('local-posthog', {
          describe:
            'Point every PostHog origin (API, app, OAuth, gateway) at http://localhost:8010\nenv: POSTHOG_WIZARD_LOCAL_POSTHOG',
          type: 'boolean',
        });
    }

    const launcher = getLauncher();
    if (launcher) cli = cli.scriptName(launcher.command);

    this.cli = cli
      // Middleware rather than an argv scan so the env path is covered too,
      // and it runs before any TUI takes the terminal.
      .middleware((argv) => {
        if (typeof argv.logFile === 'string' && argv.logFile) {
          configureLogFile({ path: argv.logFile, pin: true });
        }
        // The one place local targets are resolved; everything downstream reads
        // getLocalDev().
        initLocalDev(argv);
        initTuiRenderer(argv.tui);
        initContextMillVersion(argv.contextMillVersion);
        // `run` scanned the command line and the environment before yargs;
        // this catches any other form of the opt-out yargs accepts.
        if (resolveNoTelemetry(argv)) setTelemetryOptOut(true);

        // Temporary.
        const notice = localMcpSkillsNotice({
          localDev: argv.localDev as boolean | undefined,
          localMcp: argv.localMcp as boolean | undefined,
          localContextMill: argv.localContextMill as boolean | undefined,
        });
        if (notice) {
          process.stderr.write(`\n\x1b[33m! ${notice}\x1b[0m\n\n`);
        }
      })
      // A local context-mill server has no releases to pin.
      .check((argv) => {
        if (
          argv.contextMillVersion &&
          localDevFromArgv(argv).localContextMill
        ) {
          throw new Error(
            '--context-mill-version cannot be combined with --local-context-mill or --local-dev. Add --no-local-context-mill to keep the other local targets.',
          );
        }
        return true;
      })
      .strictOptions()
      // Reject unrecognized commands (e.g. `wizard bogus`) instead of letting
      // them fall through to the default `$0` integration flow.
      .strictCommands()
      // Print a concise error and point to `--help`, instead of yargs' default
      // of dumping the entire usage screen under every failure.
      .fail((msg, err) => {
        // A handler that ended the run already said why.
        if (err instanceof RunEnded) throw err;
        const text = msg || (err && err.message) || 'Invalid arguments';
        process.stderr.write(
          `\n\x1b[1;91m✖ ${text}\x1b[0m\n` +
            `  Run \`${wizardCommand()} --help\` to see available commands and options.\n\n`,
        );
        emitWizardError({ code: ErrorCodes.CliBadArgs, message: text });
        endWith(1);
      })
      // `--help` and `--version` end through the run's code, not the process.
      .exitProcess(false)
      .help()
      .alias('help', 'h')
      .version(VERSION)
      .alias('version', 'v');
  }

  /** Start a chain for one command line; `args` excludes the program and script. */
  static for(args: readonly string[]): Wizard {
    return new Wizard(args);
  }

  /** The declared command and option names, aliases included, that analytics may report. */
  grammar(): CommandGrammar {
    // @types/yargs 16 leaves out getOptions, which yargs 16 has.
    const {
      boolean: flags,
      alias,
      key,
    } = (
      this.cli as unknown as {
        getOptions(): {
          boolean: string[];
          alias: Record<string, string[]>;
          key: Record<string, unknown>;
        };
      }
    ).getOptions();
    const withAliases = (name: string) => [name, ...(alias[name] ?? [])];
    return {
      flags: new Set(flags.flatMap(withAliases)),
      options: new Set([
        ...Object.keys(key).flatMap(withAliases),
        ...this.commandOptions,
      ]),
      commands: new Set(this.commandNames),
    };
  }

  /** Register one or more commands with yargs. */
  use(...cmds: Command[]): this {
    for (const cmd of cmds) {
      this.commandNames.push(
        ...commandKeys(cmd.name).filter((name) => name !== '$0'),
      );
      this.commandOptions.push(...declaredOptionNames(cmd));
      this.cli = this.cli.command(toCommandModule(cmd, []));
    }
    return this;
  }

  /** Parse the command line and dispatch to the matching registered command. */
  init(): void {
    // In published builds, `--ci` is undeclared, so yargs would reject it as
    // an unknown argument — accurate but unhelpful, since --help doesn't list
    // --ci either and the user has no path forward. POSTHOG_WIZARD_CI silently
    // no-ops for the same reason (yargs only resolves env vars for declared
    // options). Detect both up front and exit with a message that explains why.
    if (IS_PRODUCTION_BUILD) {
      const args = this.args;
      const argvHasCI = args.some(
        (a) => a === '--ci' || a === '--no-ci' || a.startsWith('--ci='),
      );
      const envHasCI =
        process.env.POSTHOG_WIZARD_CI != null &&
        process.env.POSTHOG_WIZARD_CI !== '';
      if (argvHasCI || envHasCI) {
        process.stderr.write(
          `\n\x1b[1;91m✖ CI mode is not currently supported in published builds.\x1b[0m\n\n`,
        );
        emitWizardError({
          code: ErrorCodes.CliFlagUnavailable,
          message: 'CI mode is not supported in published builds.',
        });
        endWith(1);
      }

      // --sequence / --model / --capture-aio / --tui are dev/test-only.
      // In published builds the env vars would silently no-op, so reject them
      // explicitly instead.
      const argvHasOverride = args.some(
        (a) =>
          a === '--sequence' ||
          a.startsWith('--sequence=') ||
          a === '--model' ||
          a.startsWith('--model=') ||
          a === '--capture-aio' ||
          a === '--no-capture-aio' ||
          a.startsWith('--capture-aio=') ||
          a === '--tui' ||
          a.startsWith('--tui='),
      );
      const envHasOverride =
        (process.env.POSTHOG_WIZARD_SEQUENCE != null &&
          process.env.POSTHOG_WIZARD_SEQUENCE !== '') ||
        (process.env.POSTHOG_WIZARD_MODEL != null &&
          process.env.POSTHOG_WIZARD_MODEL !== '') ||
        (process.env.POSTHOG_WIZARD_CAPTURE_AIO != null &&
          process.env.POSTHOG_WIZARD_CAPTURE_AIO !== '') ||
        (process.env.POSTHOG_WIZARD_TUI != null &&
          process.env.POSTHOG_WIZARD_TUI !== '');
      if (argvHasOverride || envHasOverride) {
        process.stderr.write(
          `\n\x1b[1;91m✖ The --sequence, --model, --capture-aio, and --tui overrides are not available in published builds.\x1b[0m\n\n`,
        );
        emitWizardError({
          code: ErrorCodes.CliFlagUnavailable,
          message:
            'The --sequence, --model, --capture-aio, and --tui overrides are not available in published builds.',
        });
        endWith(1);
      }

      // `--local-mcp` used to be declared unconditionally, so published builds
      // accepted it and quietly aimed the run at localhost. Reject explicitly.
      const argvHasLocalTarget = args.some((a) =>
        LOCAL_TARGET_FLAGS.some(
          (f) => a === `--${f}` || a === `--no-${f}` || a.startsWith(`--${f}=`),
        ),
      );
      const envHasLocalTarget = LOCAL_TARGET_ENV_VARS.some(
        (k) => process.env[k] != null && process.env[k] !== '',
      );
      if (argvHasLocalTarget || envHasLocalTarget) {
        process.stderr.write(
          `\n\x1b[1;91m✖ The --local-dev, --local-context-mill, --local-mcp, and --local-posthog targets are not available in published builds.\x1b[0m\n` +
            `  They point the wizard at development servers on localhost.\n\n`,
        );
        emitWizardError({
          code: ErrorCodes.CliFlagUnavailable,
          message:
            'The --local-dev, --local-context-mill, --local-mcp, and --local-posthog targets are not available in published builds.',
        });
        endWith(1);
      }
    }
    this.cli.wrap(process.stdout.isTTY ? this.cli.terminalWidth() : 80).parse();
  }
}

/** Excludes bare `local`: `wizard mcp add --local` stays available in prod. */
const LOCAL_TARGET_FLAGS = [
  'local-dev',
  'local-context-mill',
  'local-mcp',
  'local-posthog',
] as const;

const LOCAL_TARGET_ENV_VARS = [
  'POSTHOG_WIZARD_LOCAL_DEV',
  'POSTHOG_WIZARD_LOCAL_CONTEXT_MILL',
  'POSTHOG_WIZARD_LOCAL_MCP',
  'POSTHOG_WIZARD_LOCAL_POSTHOG',
] as const;

/** A command's option names and aliases, its subcommands' included. */
function declaredOptionNames(cmd: Command): string[] {
  return [
    ...Object.entries(cmd.options ?? {}).flatMap(([name, option]) => [
      name,
      ...[option.alias ?? []].flat(),
    ]),
    ...(cmd.children ?? []).flatMap(declaredOptionNames),
  ];
}
