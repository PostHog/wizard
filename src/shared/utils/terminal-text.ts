import { randomBytes } from 'node:crypto';

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);

const charRange = (from: number, to: number) =>
  `${String.fromCharCode(from)}-${String.fromCharCode(to)}`;

const CONTROLS = `${charRange(0x00, 0x08)}${charRange(0x0b, 0x1f)}${charRange(
  0x7f,
  0x9f,
)}`;
const BIDI_CONTROLS = '\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069';

const TERMINAL_SEQUENCE = new RegExp(
  [
    `${ESC}\\[[0-?]*[ -/]*[@-~]`,
    `${ESC}[\\]PX^_][^${CONTROLS}]*(?:${BEL}|${ESC}\\\\)`,
    `${ESC}[ -/]*[0-OQ-WYZ\\\\\`-~]?`,
    `[${CONTROLS}${BIDI_CONTROLS}]`,
  ].join('|'),
  'g',
);
const STRING_SEQUENCE = new RegExp(`^${ESC}[\\]PX^_]`);
const STYLE_SEQUENCE = new RegExp(`^${ESC}\\[[0-9;:]*m$`);
export const HYPERLINK_ID = randomBytes(12).toString('hex');
const WIZARD_LINK_OPEN = `${ESC}]8;id=${HYPERLINK_ID};`;
const LINK_CLOSE = new RegExp(`^${ESC}\\]8;;(?:${BEL}|${ESC}\\\\)$`);

function sanitize(text: string, keep: (sequence: string) => boolean): string {
  return text.replace(TERMINAL_SEQUENCE, (sequence) =>
    keep(sequence) ? sequence : '',
  );
}

export function keepTerminalStyling(text: string): string {
  return sanitize(text, (sequence) => STYLE_SEQUENCE.test(sequence));
}

export function keepTerminalFrame(text: string): string {
  return sanitize(
    text,
    (sequence) =>
      sequence.startsWith(WIZARD_LINK_OPEN) ||
      LINK_CLOSE.test(sequence) ||
      (sequence.length > 1 &&
        sequence.startsWith(ESC) &&
        !STRING_SEQUENCE.test(sequence)),
  );
}

export function frameFilteredStream(
  stream: NodeJS.WriteStream,
): NodeJS.WriteStream {
  const write = (chunk: unknown, ...rest: unknown[]): boolean =>
    (stream.write as (...args: unknown[]) => boolean)(
      typeof chunk === 'string' ? keepTerminalFrame(chunk) : chunk,
      ...rest,
    );
  return new Proxy(stream, {
    get(target, key) {
      if (key === 'write') return write;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}
