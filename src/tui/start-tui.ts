/**
 * start-tui.ts — Puts a new store's screens on the terminal, drawn by Ink or
 * by the Go TUI.
 *
 * Both draw in the terminal's alternate screen buffer so the wizard
 * doesn't pollute scrollback history. On exit, the previous terminal
 * content is restored and a single exit summary line is printed.
 */

import { render } from 'ink';
import { createElement } from 'react';
import { WizardStore, type ProgramId } from './store.js';
import { App } from './App.js';
import { enterDarkTerminal, releaseTerminal } from './terminal.js';
import { analytics } from '@utils/analytics';
import { logToFile } from '@utils/debug';
import { getExitLine } from './exit-line.js';
import { reportProgramStatus } from './program-status.js';
import { ErrorCodes, WizardError } from '@shared/errors';
import { getTuiRenderer, type TuiRenderer } from '@shared/tui-renderer';
import { ttyStatusTerminal, type StatusTerminal } from '@utils/terminal-status';
import { drawsInGo, startGoScreens } from './go/screens.js';

export { releaseTerminal };

/** What draws the screens. */
type Screens = {
  /** Where the run's status and the window title go while it draws. */
  status: StatusTerminal;
  /** Stop drawing and give the terminal back; no promise means it already has. */
  stop: () => void | Promise<void>;
  /** The same with no time to wait, for the process's exit. */
  kill: () => void;
};

function startInkScreens(store: WizardStore, onInterrupt: () => void): Screens {
  enterDarkTerminal();
  const { unmount, waitUntilExit } = render(createElement(App, { store }));
  let stopped = false;
  const stop = (): void => {
    stopped = true;
    unmount();
    releaseTerminal();
  };
  // Ink unmounts itself on ctrl+c (exitOnCtrlC) but that alone doesn't
  // end the process: background handles (e.g. the OAuth callback server)
  // keep the event loop alive. `stopped` still false means Ink tore itself
  // down rather than the host, so the caller ends the run.
  void waitUntilExit().then(() => {
    if (!stopped) onInterrupt();
  });
  return { status: ttyStatusTerminal, stop, kill: stop };
}

/** The TUI this run was asked for, or Ink with a notice where Go can't draw it. */
function pickRenderer(program: ProgramId): TuiRenderer {
  if (getTuiRenderer() === 'ink') return 'ink';
  if (process.stdout.isTTY && drawsInGo(program)) return 'go';
  const why = process.stdout.isTTY
    ? 'the Go TUI does not draw this command yet'
    : 'the Go TUI needs a terminal for its output';
  process.stderr.write(`\x1b[33m! Using the Ink TUI: ${why}.\x1b[0m\n`);
  return 'ink';
}

/**
 * Show `program`'s screens. `onInterrupt` runs on Ctrl+C and `onCrash` when the
 * Go TUI can't go on; the caller ends the run.
 */
export function startTUI(
  version: string,
  program: ProgramId,
  onInterrupt: () => void,
  onCrash: (error: Error) => void = (error) => {
    throw error;
  },
): {
  /** Give the terminal back and print the exit line; with Ink that is done when this returns. */
  unmount: () => Promise<void>;
  store: WizardStore;
  waitForSetup: () => Promise<void>;
} {
  // Raw mode needs a terminal on stdin; Ink otherwise fails later as an unhandled rejection.
  if (!process.stdin.isTTY) {
    throw new WizardError(
      'This command needs an interactive terminal (stdin is not a TTY). Run the wizard directly in a terminal, not through a pipe or script.',
      undefined,
      ErrorCodes.CliInteractiveRequired,
    );
  }

  const store = new WizardStore(program);
  store.version = version;

  const renderer = pickRenderer(program);
  const screens =
    renderer === 'go'
      ? startGoScreens(store, program, { onInterrupt, onCrash })
      : startInkScreens(store, onInterrupt);

  const stopStatus = reportProgramStatus(store, screens.status);

  analytics.setTag('program_id', program);
  analytics.setTag('tui_renderer', renderer);
  // The launch marker — the first event of every TUI run, captured under
  // the run's anonymous id and merged into the user once they log in.
  analytics.wizardCapture('started', { program_id: program });

  // Fire the program steps' init work (e.g. the health-check pre-flight)
  // now that the screens are rendering — store construction alone must
  // not trigger it.
  store.runInitHooks();

  // Tearing down raw mode with a TTY read still pending surfaces a
  // benign 'read EIO' on stdin (macOS); without a handler Node treats
  // it as an uncaught exception and prints a stack over the exit line.
  process.stdin.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code !== 'EIO') throw err;
  });

  // On exit: stop drawing, leave the alt screen (restores previous content),
  // then print the exit summary line into the main buffer.
  let unmounting: Promise<void> | null = null;
  let left = false;
  const leave = (): void => {
    if (left) return;
    left = true;
    process.stdout.write(getExitLine(store) + '\n');
  };
  const unmount = (): Promise<void> => {
    if (unmounting) return unmounting;
    // Timestamp the teardown — everything printed into the alt screen dies here.
    logToFile(
      `[start-tui] unmounting TUI, leaving alt screen (exitCode=${
        process.exitCode ?? 'unset'
      })`,
    );
    stopStatus();
    const stopping = screens.stop();
    if (stopping) return (unmounting = stopping.then(leave));
    leave();
    return (unmounting = Promise.resolve());
  };
  process.on('exit', () => {
    if (left) return;
    stopStatus();
    screens.kill();
    leave();
  });

  return {
    unmount,
    store,
    waitForSetup: () => store.getGate('intro'),
  };
}
