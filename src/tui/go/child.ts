/**
 * The Go TUI's process: starts it on this terminal, talks to it over a private
 * channel, starts it again once if it dies, and gives the terminal back.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:net';
import type { Duplex } from 'node:stream';
import { logToFile } from '@utils/debug';
import { goTuiError } from './error.js';
import { PROTOCOL, type Frame, type FromGo, type ToGo } from './protocol.js';

const READY_MS = 10_000;
const CLOSE_MS = 2_000;
const RESTARTS = 1;

// Leave the alternate screen, then show the cursor and drop bracketed paste, the keyboard modes and the colours.
const RESET_TERMINAL =
  '\x1b[?1049l\x1b[?25h\x1b[?2004l\x1b[<u\x1b[>4;0m\x1b[0m';

export type GoTui = {
  /** Show this frame, now or as soon as it listens. */
  show: (frame: Frame) => void;
  /** Write an escape sequence to the terminal between frames, or directly once it has gone. */
  write: (sequence: string) => void;
  /** Quit it and give the terminal back. */
  close: () => Promise<void>;
  /** The same with no time to wait, for the process's exit. */
  kill: () => void;
};

export function launchGoTui(
  binary: string,
  handlers: {
    onMessage: (message: FromGo) => void;
    /** It died again after its restart, or can't be used at all. The terminal is back by then. */
    onCrash: (error: Error) => void;
  },
): GoTui {
  const restoreTerminal = terminalRestorer();
  let child: ChildProcess | null = null;
  let channel: Duplex | null = null;
  let ready = false;
  let restarts = RESTARTS;
  let frame: Frame | null = null;
  let waiting: ToGo[] = [];
  let closing: Promise<void> | null = null;
  let onGone: () => void = () => undefined;

  const send = (message: ToGo): void => {
    channel?.write(`${JSON.stringify(message)}\n`);
  };

  const start = (): void => {
    const started = spawnGoTui(binary, (opened) => {
      if (child !== started) return opened.destroy();
      channel = opened;
      // A write as it dies fails here; its exit is what gets handled.
      opened.on('error', (error) =>
        logToFile(`[go-tui] channel: ${error.message}`),
      );
      readMessages(opened, (message) => {
        if (child === started) receive(message);
      });
    });
    child = started;
    logToFile(`[go-tui] started ${started.pid ?? '?'} from ${process.pid}`);
    const readyTimer = setTimeout(() => started.kill('SIGKILL'), READY_MS);
    started.stderr?.on('data', (text: Buffer) =>
      logToFile(`[go-tui] ${text.toString().trimEnd()}`),
    );
    const gone = (why: string, clean: boolean): void => {
      clearTimeout(readyTimer);
      if (child !== started) return;
      logToFile(`[go-tui] ${why}`);
      child = null;
      channel?.destroy();
      channel = null;
      ready = false;
      if (!clean || !closing) restoreTerminal();
      onGone();
      if (closing) return;
      if (restarts-- > 0) start();
      else handlers.onCrash(goTuiError(`The Go TUI stopped: ${why}.`));
    };
    started.once('error', (error) => gone(error.message, false));
    started.once('exit', (code, signal) => {
      gone(signal ? `ended by ${signal}` : `exited ${code ?? '?'}`, code === 0);
    });
    const receive = (message: FromGo): void => {
      if (message.type !== 'ready') return handlers.onMessage(message);
      clearTimeout(readyTimer);
      if (message.protocol !== PROTOCOL) {
        void close();
        handlers.onCrash(
          goTuiError(
            `The Go TUI speaks version ${message.protocol} of the Wizard's messages, not ${PROTOCOL}.`,
          ),
        );
        return;
      }
      ready = true;
      waiting.forEach(send);
      waiting = [];
      if (frame) send(frame);
    };
  };

  const kill = (): void => {
    if (!child) return;
    child.kill('SIGKILL');
    child = null;
    restoreTerminal();
  };

  const close = (): Promise<void> => {
    closing ??= new Promise<void>((resolve) => {
      if (!child) return resolve();
      onGone = resolve;
      if (!ready) child.kill('SIGKILL');
      else send({ type: 'close' });
      const stuck = child;
      setTimeout(() => stuck.kill('SIGKILL'), CLOSE_MS).unref();
    });
    return closing;
  };

  start();
  return {
    show: (next) => {
      frame = next;
      if (ready) send(next);
    },
    write: (data) => {
      if (ready) send({ type: 'raw', data });
      else if (child && !closing) waiting.push({ type: 'raw', data });
      else process.stdout.write(data);
    },
    close,
    kill,
  };
}

/** Start the binary on this terminal and hand over its channel: a socket on file descriptor 3, or on Windows a named pipe it dials with a one-time token. */
function spawnGoTui(
  binary: string,
  onChannel: (channel: Duplex) => void,
): ChildProcess {
  if (process.platform !== 'win32') {
    const child = spawn(binary, [], {
      stdio: ['inherit', 'inherit', 'pipe', 'pipe'],
    });
    // After the caller has the child it checks the channel against.
    queueMicrotask(() => onChannel(child.stdio[3] as Duplex));
    return child;
  }
  const pipe = `\\\\.\\pipe\\wizard-tui-${randomUUID()}`;
  const token = Buffer.from(randomUUID());
  const server = createServer((socket) => {
    let head = Buffer.alloc(0);
    const onData = (data: Buffer): void => {
      head = Buffer.concat([head, data]);
      const end = head.indexOf('\n');
      if (end < 0 && head.length <= token.length) return;
      socket.off('data', onData);
      const given = head.subarray(0, Math.max(end, 0));
      if (given.length !== token.length || !timingSafeEqual(given, token)) {
        socket.destroy();
        return;
      }
      server.close();
      socket.pause();
      socket.unshift(head.subarray(end + 1));
      onChannel(socket);
    };
    socket.on('data', onData);
    socket.on('error', () => undefined);
  });
  server.on('error', (error) => logToFile(`[go-tui] pipe: ${error.message}`));
  server.listen(pipe);
  const child = spawn(binary, [], {
    stdio: ['inherit', 'inherit', 'pipe'],
    env: {
      ...process.env,
      WIZARD_TUI_PIPE: pipe,
      WIZARD_TUI_TOKEN: token.toString(),
    },
  });
  child.once('exit', () => server.close());
  return child;
}

function readMessages(
  channel: Duplex,
  onMessage: (message: FromGo) => void,
): void {
  let rest = '';
  channel.setEncoding('utf8');
  channel.on('data', (text: string) => {
    const lines = (rest + text).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) onMessage(JSON.parse(line) as FromGo);
  });
}

/** Puts the terminal back as it is now, whatever a killed process left it in. */
function terminalRestorer(): () => void {
  const stty = (args: string[]): string =>
    process.platform === 'win32'
      ? ''
      : spawnSync('stty', args, {
          stdio: ['inherit', 'pipe', 'ignore'],
          encoding: 'utf8',
        }).stdout ?? '';
  const settings = stty(['-g']).trim();
  return () => {
    process.stdout.write(RESET_TERMINAL);
    if (settings) {
      stty([settings]);
    } else {
      // Windows sets a fixed mode for each, so a round trip leaves the normal one.
      process.stdin.setRawMode(true);
      process.stdin.setRawMode(false);
    }
  };
}
