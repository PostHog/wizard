/**
 * Report a program's status to the terminal with the Program Status Protocol
 * (OSC 7501): https://www.superlogical.com/rex/docs/build/program-status
 *
 * Fire and forget: the protocol's feature query needs a stdin reply, and Ink
 * owns stdin. Terminals ignore an OSC they do not know.
 */

export type ProgramState = 'idle' | 'working' | 'done' | 'blocked' | 'error';
export type BlockedKind = 'permission' | 'question' | 'auth';

/** One record's report. `clear` removes the record and every record beneath it. */
export type StatusReport =
  | { state: 'clear'; id?: string }
  | {
      state: ProgramState;
      /** Slash-separated path of the record; absent is the root. */
      id?: string;
      kind?: BlockedKind;
      /** 0–100; absent is indeterminate. */
      progress?: number;
      app?: string;
      title?: string;
      msg?: string;
    };

const MSG_MAX_BYTES = 2048;
const TITLE_MAX_BYTES = 192;
const ID_SEGMENT = /^[A-Za-z0-9_.+-]{1,32}$/;
const APP = /^[A-Za-z0-9_.+-]{1,32}$/;

/** The OSC 7501 sequence for `report`, or null when its id or app breaks the grammar. */
export function formatStatusReport(report: StatusReport): string | null {
  const pairs: string[] = [`state=${report.state}`];
  if (report.id !== undefined) {
    if (!isValidId(report.id)) return null;
    pairs.push(`id=${report.id}`);
  }
  if (report.state !== 'clear') {
    if (report.kind && report.state === 'blocked') {
      pairs.push(`kind=${report.kind}`);
    }
    if (
      report.progress !== undefined &&
      (report.state === 'working' || report.state === 'blocked')
    ) {
      const progress = Math.round(report.progress);
      if (progress >= 0 && progress <= 100) pairs.push(`progress=${progress}`);
    }
    if (report.app !== undefined) {
      if (!APP.test(report.app)) return null;
      pairs.push(`app=${report.app}`);
    }
    const title = encodeText(report.title, TITLE_MAX_BYTES);
    if (title) pairs.push(`title=${title}`);
    const msg = encodeText(report.msg, MSG_MAX_BYTES);
    if (msg) pairs.push(`msg=${msg}`);
  }
  return `\x1b]7501;${pairs.join(':')}\x1b\\`;
}

/** Where a host sends the run's status: the records and the window title. */
export type StatusTerminal = {
  report(report: StatusReport): void;
  /** Set the window title (OSC 2). */
  setTitle(title: string): void;
  /** Push the window title on the terminal's title stack. */
  saveTitle(): void;
  /** Reset the window title, then pop the one `saveTitle` pushed where the terminal keeps a title stack. */
  restoreTitle(): void;
};

/** A status terminal that sends its sequences to `write`. */
export const statusTerminal = (
  write: (sequence: string) => void,
): StatusTerminal => ({
  report: (report) => {
    const sequence = formatStatusReport(report);
    if (sequence) write(sequence);
  },
  setTitle: (title) => {
    const line = oneLine(title);
    if (line) write(`\x1b]2;${line}\x1b\\`);
  },
  saveTitle: () => write('\x1b[22;2t'),
  restoreTitle: () => write('\x1b]2;\x1b\\\x1b[23;2t'),
});

/** The terminal on stderr, written only when stderr is a TTY. */
export const ttyStatusTerminal = statusTerminal(writeTerminal);

/** Write to stderr when it is a TTY; Ink owns stdout and repaints whole frames. */
function writeTerminal(sequence: string): void {
  if (!process.stderr.isTTY) return;
  try {
    process.stderr.write(sequence);
  } catch {
    // Terminal status is a nicety. It must never be the thing that ends a run.
  }
}

function isValidId(id: string): boolean {
  const segments = id.split('/');
  return (
    id.length <= 128 &&
    segments.length <= 8 &&
    segments.every((s) => ID_SEGMENT.test(s))
  );
}

// CSI sequences such as colours, then C0, DEL and C1 controls; terminals discard a report whose text holds one.
// eslint-disable-next-line no-control-regex
const CSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]+/g;

/** One line of base64 UTF-8 text, at most `maxBytes` before encoding; undefined when empty. */
function encodeText(
  text: string | undefined,
  maxBytes: number,
): string | undefined {
  let line = oneLine(text);
  if (!line) return undefined;
  if (Buffer.byteLength(line) > maxBytes) {
    const budget = maxBytes - Buffer.byteLength('…');
    let kept = '';
    let bytes = 0;
    for (const char of line) {
      bytes += Buffer.byteLength(char);
      if (bytes > budget) break;
      kept += char;
    }
    line = kept.trimEnd() + '…';
  }
  return Buffer.from(line, 'utf8').toString('base64');
}

/** `text` on one line, with escape sequences and control characters removed. */
function oneLine(text: string | undefined): string {
  return (text ?? '')
    .replace(CSI, '')
    .replace(CONTROL, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
