/** The CLI owns the process: SIGINT, SIGTERM and SIGHUP abort the host's signal, and the host's code is the exit. */
import { ErrorCodes, emitWizardError } from '@shared/errors';

/**
 * Where a run's code goes. Outside `collectEnd` it exits the process. Inside, it
 * settles the `collectEnd` promise, so a program that runs the Wizard in its own
 * process, such as hog, keeps its process and gets the code.
 */
interface Ending {
  end(code: number): void;
  track(work: Promise<unknown>): void;
}

const EXIT_PROCESS: Ending = {
  end: (code) => void flushThenExit(code),
  // The run already ended, and the process exits with its code.
  track: (work) =>
    void work.catch((error: unknown) => {
      if (!(error instanceof RunEnded)) throw error;
    }),
};

let ending: Ending = EXIT_PROCESS;

const drain = (stream: NodeJS.WriteStream): Promise<void> =>
  new Promise((resolve) => stream.write('', () => resolve()));

/** Exit once stdout and stderr have flushed, so a slow pipe keeps the whole output. */
async function flushThenExit(code: number): Promise<void> {
  await Promise.all([drain(process.stdout), drain(process.stderr)]);
  process.exit(code);
}

/**
 * End with the code `run` resolves; the only way a host's run ends the
 * process. A rejection prints the PHW error line and ends with 1.
 */
export function exitWith(run: () => Promise<number>): void {
  const owner = ending;
  owner.track(
    run()
      .catch((error: unknown) => {
        if (error instanceof RunEnded) return error.code;
        emitWizardError({
          code: ErrorCodes.InternalUnhandled,
          message: error instanceof Error ? error.message : String(error),
        });
        return 1;
      })
      .then((code) => owner.end(code)),
  );
}

/** Thrown by `endWith` so nothing after it runs. `collectEnd` and `exitWith` catch it. */
export class RunEnded extends Error {
  constructor(readonly code: number) {
    super(`The run ended with ${code}.`);
    this.name = 'RunEnded';
  }
}

/** End the run with `code` now, where the CLI would have called `process.exit`. */
export function endWith(code: number): never {
  ending.end(code);
  throw new RunEnded(code);
}

/** Count `work` as part of the run, so `collectEnd` waits for it. `toCommandModule` passes each handler's returned promise. */
export function trackWork(work: Promise<unknown>): void {
  ending.track(work);
}

/**
 * Run `start`, which parses a command line, and resolve the code the run ends
 * with instead of exiting. The first code wins, as the first `process.exit`
 * would. A run that ends nowhere, such as `--help`, resolves 0 once the work it
 * started has settled.
 */
export async function collectEnd(
  start: () => void | Promise<void>,
): Promise<number> {
  let settle!: (code: number) => void;
  const ended = new Promise<number>((resolve) => (settle = resolve));
  let code: number | undefined;
  const pending = new Set<Promise<unknown>>();
  const previous = ending;
  const end = (next: number) => {
    if (code !== undefined) return;
    code = next;
    settle(next);
  };
  ending = {
    end,
    track(work) {
      const settled = work.then(
        () => undefined,
        (error: unknown) => {
          if (error instanceof RunEnded) return;
          emitWizardError({
            code: ErrorCodes.InternalUnhandled,
            message: error instanceof Error ? error.message : String(error),
          });
          end(1);
        },
      );
      pending.add(settled);
      void settled.then(() => pending.delete(settled));
    },
  };
  try {
    try {
      await start();
    } catch (error) {
      if (!(error instanceof RunEnded)) throw error;
    }
    while (code === undefined && pending.size > 0) {
      await Promise.race([ended, ...pending]);
    }
    return code ?? 0;
  } finally {
    ending = previous;
  }
}

/**
 * Run a host with a signal SIGINT, SIGTERM and SIGHUP abort (the reason is the
 * signal name), and settle as it does. A closed terminal sends SIGHUP, which
 * the hosts end like Ctrl-C. The listeners go once it settles, so what runs
 * after it, such as a fallback with no screens, ends on Ctrl-C as Node does.
 */
export async function underSignals(
  run: (signal: AbortSignal) => Promise<number>,
): Promise<number> {
  const controller = new AbortController();
  const onSignal = (name: NodeJS.Signals) => {
    if (name === 'SIGHUP') hungUp = true;
    controller.abort(name);
  };
  // Attached up front: a first touch of a stream after a hangup reopens the dead terminal and blocks.
  for (const stream of OUTPUT_STREAMS) stream.on('error', onOutputError);
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  process.on('SIGHUP', onSignal);
  try {
    return await run(controller.signal);
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    process.off('SIGHUP', onSignal);
    // After a hangup the exit drain still writes to the dead terminal, so the guard stays.
    if (!hungUp) {
      for (const stream of OUTPUT_STREAMS) stream.off('error', onOutputError);
    }
  }
}

const OUTPUT_STREAMS = [process.stdout, process.stderr];
let hungUp = false;

/** A write to a closed terminal fails; that ends nothing, so the run still reports its end. */
function onOutputError(error: NodeJS.ErrnoException): void {
  // EIO can land before the SIGHUP does, and only a gone terminal raises it.
  if (error.code === 'EIO') return;
  if (hungUp && HANGUP_WRITE_ERRORS.has(error.code ?? '')) return;
  throw error;
}

const HANGUP_WRITE_ERRORS = new Set(['EPIPE', 'ERR_STREAM_DESTROYED']);

/** Run a host under the signals, then exit with the code it resolves. */
export function withSignals(
  run: (signal: AbortSignal) => Promise<number>,
): void {
  exitWith(() => underSignals(run));
}
