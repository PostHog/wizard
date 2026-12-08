import { hideBin } from 'yargs/helpers';
import type { CommandSummary } from '@cli';
import { setLauncher, type Launcher } from '@shared/launcher';
import { claimProcess } from '@shared/process-owner';
import { runOptsOut, setTelemetryOptOut } from '@shared/telemetry-opt-out';
import { withoutProjectBins } from '@shared/project-bin-path';

export type { CommandSummary, Launcher };

export interface RunOptions {
  /** The program running the Wizard in its own process. Leave it out for the `wizard` binary. */
  launcher?: Launcher;
  /**
   * The launcher's own telemetry opt-out, such as hog's `--no-telemetry`,
   * `HOG_NO_TELEMETRY` or `DO_NOT_TRACK`. It stops every analytics event and
   * the run-state upload, as `--no-telemetry` does.
   */
  noTelemetry?: boolean;
}

/**
 * Run one `wizard` command line in this process and resolve its exit code.
 * Nothing here ends the process, so another program can run the Wizard in its
 * own process, as hog does. `args` excludes the program and script, as
 * `hideBin(process.argv)` does.
 *
 * Call it once per process, as hog does. `ending` in
 * `src/cli/runners/signals.ts` and the module-level `analytics` client are
 * process-wide: overlapping runs end through each other's owner, and a later
 * run inherits the first run's analytics tags and sends no finished event.
 */
export async function run(
  args: readonly string[],
  options: RunOptions = {},
): Promise<number> {
  // Before any module that builds text naming the Wizard's command loads.
  setLauncher(options.launcher);
  // Before prepareProcess loads the analytics client, so a failure there sends nothing either.
  setTelemetryOptOut(runOptsOut(args, options.noTelemetry === true));
  await prepareProcess();

  const [{ recoverOrphanedSettingsBackups }, { runCli }] = await Promise.all([
    import('@shared/claude-settings'),
    import('@cli'),
  ]);

  // Heal any .claude/settings backup a previous interrupted run left orphaned,
  // before anything else reads Claude settings — conflict detection, OAuth, and
  // the agent all need to see the user's real settings file. The install dir is
  // read directly from the arguments because yargs hasn't parsed yet.
  recoverOrphanedSettingsBackups(resolveInstallDir(args));

  return runCli(args, { noTelemetry: options.noTelemetry });
}

/**
 * Every top-level command `run` accepts, with its aliases and description, for
 * a launcher that checks a name before it runs the Wizard. Runs nothing.
 */
export async function listCommands(): Promise<CommandSummary[]> {
  const cli = await import('@cli');
  return cli.listCommands();
}

/** The `wizard` binary: run `process.argv` and exit with its code. */
export async function runFromProcessArgv(): Promise<void> {
  claimProcess();
  setTelemetryOptOut(runOptsOut(hideBin(process.argv)));
  await prepareProcess();
  const { exitWith } = await import('@cli');
  exitWith(() => run(hideBin(process.argv)));
}

let processPrepared: Promise<void> | undefined;

/**
 * Process-wide setup. The PATH scrub runs on every run; the dispatcher and the
 * proxy interceptor are set up once, because a second one would stack on the first.
 */
function prepareProcess(): Promise<void> {
  // Before anything can run a command by name, including at import time, so
  // every other module loads after it. On every run, because the program that
  // runs the Wizard may change PATH between runs.
  process.env.PATH = withoutProjectBins(process.env.PATH ?? '');
  if (process.platform === 'win32') {
    process.env.NoDefaultCurrentDirectoryInExePath = '1';
  }

  processPrepared ??= (async () => {
    const [{ Agent, setGlobalDispatcher }, { routeAxiosThroughEnvProxy }] =
      await Promise.all([import('undici'), import('@shared/http-proxy')]);
    /*
     * TODO(#1198): remove when fetch over HTTP/2 is safe on Node 26. Remove when all
     * of these are true:
     *  - nodejs/node no longer creates an orphan ClientHttp2Stream when a client
     *    session gets HEADERS for a stream id it already reset. Repro: abort a fetch
     *    before its response headers, then idle 4s on Node 26. Fixed when the
     *    process survives.
     *  - modelcontextprotocol/typescript-sdk#2526 is closed.
     *  - pi-coding-agent's CLI drops `allowH2: false` from its http-dispatcher.
     * Same workaround as pi's CLI and typescript-sdk#2526: HTTP/1.1 only.
     */
    setGlobalDispatcher(new Agent({ allowH2: false }));

    // axios would send https to an env proxy as plain http; tunnel it instead.
    routeAxiosThroughEnvProxy();
  })();
  return processPrepared;
}

function resolveInstallDir(args: readonly string[]): string {
  const flagIndex = args.indexOf('--install-dir');
  if (flagIndex !== -1 && args[flagIndex + 1]) return args[flagIndex + 1];
  const inline = args.find((a) => a.startsWith('--install-dir='));
  if (inline) return inline.slice('--install-dir='.length);
  return process.env.POSTHOG_WIZARD_INSTALL_DIR ?? process.cwd();
}
