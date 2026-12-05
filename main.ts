import { hideBin } from 'yargs/helpers';
import type { CommandSummary } from '@cli';
import { setLauncher, type Launcher } from '@shared/launcher';
import { withoutProjectBins } from '@shared/project-bin-path';

export type { CommandSummary, Launcher };

export interface RunOptions {
  /** The program running the Wizard in its own process. Leave it out for the `wizard` binary. */
  launcher?: Launcher;
}

/**
 * Run one `wizard` command line in this process and resolve its exit code.
 * Nothing here ends the process, so another program can run the Wizard in its
 * own process, as hog does. `args` excludes the program and script, as
 * `hideBin(process.argv)` does.
 */
export async function run(
  args: readonly string[],
  options: RunOptions = {},
): Promise<number> {
  // Before any module that builds text naming the Wizard's command loads.
  setLauncher(options.launcher);

  // Before anything can run a command by name, including at import time, so
  // every other module loads below.
  process.env.PATH = withoutProjectBins(process.env.PATH ?? '');
  if (process.platform === 'win32') {
    process.env.NoDefaultCurrentDirectoryInExePath = '1';
  }

  const { Agent, setGlobalDispatcher } = await import('undici');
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
  const { routeAxiosThroughEnvProxy } = await import('@shared/http-proxy');
  routeAxiosThroughEnvProxy();

  // Heal any .claude/settings backup a previous interrupted run left orphaned,
  // before anything else reads Claude settings — conflict detection, OAuth, and
  // the agent all need to see the user's real settings file. The install dir is
  // read directly from the arguments because yargs hasn't parsed yet.
  const { recoverOrphanedSettingsBackups } = await import(
    '@shared/claude-settings'
  );
  recoverOrphanedSettingsBackups(resolveInstallDir(args));

  const { runCli } = await import('@cli');
  return runCli(args);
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
  const { exitWith } = await import('@cli');
  exitWith(() => run(hideBin(process.argv)));
}

function resolveInstallDir(args: readonly string[]): string {
  const flagIndex = args.indexOf('--install-dir');
  if (flagIndex !== -1 && args[flagIndex + 1]) return args[flagIndex + 1];
  const inline = args.find((a) => a.startsWith('--install-dir='));
  if (inline) return inline.slice('--install-dir='.length);
  return process.env.POSTHOG_WIZARD_INSTALL_DIR ?? process.cwd();
}
