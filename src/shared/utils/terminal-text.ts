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
const C1_STRING_INTRODUCERS = '\u0090\u0098\u009d\u009e\u009f';
const STRING_TERMINATOR = `(?:${BEL}|\u009c|${ESC}\\\\|$)`;
const STRING_PAYLOAD = `(?:${ESC}${ESC}|${ESC}(?![\\\\${ESC}])|[^${ESC}${BEL}\u009c])*`;

const TERMINAL_SEQUENCE = new RegExp(
  [
    `${ESC}\\[[0-?]*[ -/]*[@-~]`,
    `(?:${ESC}[\\]PX^_]|[${C1_STRING_INTRODUCERS}])${STRING_PAYLOAD}${STRING_TERMINATOR}`,
    `${ESC}[ -/]*[0-OQ-WYZ\\\\\`-~]?`,
    `[${CONTROLS}${BIDI_CONTROLS}]`,
  ].join('|'),
  'g',
);
const STRING_SEQUENCE = new RegExp(`^${ESC}[\\]PX^_]`);
const STYLE_SEQUENCE = new RegExp(`^${ESC}\\[[0-9;:]*m$`);
export const HYPERLINK_ID = randomBytes(12).toString('hex');
const WIZARD_LINK_OPEN = new RegExp(
  `^${ESC}\\]8;id=${HYPERLINK_ID};[^${CONTROLS}]*(?:${BEL}|${ESC}\\\\)$`,
);
const LINK_CLOSE = new RegExp(`^${ESC}\\]8;;(?:${BEL}|${ESC}\\\\)$`);

function sanitize(text: string, keep: (sequence: string) => boolean): string {
  return text.replace(TERMINAL_SEQUENCE, (sequence) =>
    keep(sequence) ? sequence : '',
  );
}

const isTextStyling = (sequence: string) =>
  STYLE_SEQUENCE.test(sequence) ||
  WIZARD_LINK_OPEN.test(sequence) ||
  LINK_CLOSE.test(sequence);

export function keepTerminalStyling(text: string): string {
  return sanitize(text, (sequence) => STYLE_SEQUENCE.test(sequence));
}

export function keepTextStyling(text: string): string {
  return sanitize(text, isTextStyling);
}

export function keepTerminalFrame(text: string): string {
  return sanitize(
    text,
    (sequence) =>
      isTextStyling(sequence) ||
      (sequence.length > 1 &&
        sequence.startsWith(ESC) &&
        !STRING_SEQUENCE.test(sequence)),
  );
}

export function filteredStream(
  stream: NodeJS.WriteStream,
  filter: (text: string) => string,
): NodeJS.WriteStream {
  const write = (chunk: unknown, ...rest: unknown[]): boolean =>
    (stream.write as (...args: unknown[]) => boolean)(
      typeof chunk === 'string' ? filter(chunk) : chunk,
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
