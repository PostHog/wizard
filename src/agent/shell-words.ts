export type ShellWord = { value: string; raw: string; hasGlob?: boolean };

type Scan = { text: string; end: number };

const DOUBLE_QUOTE_ESCAPES = new Set(['$', '`', '"', '\\']);

function singleQuoted(command: string, start: number): Scan | undefined {
  const close = command.indexOf("'", start + 1);
  if (close < 0) return undefined;
  return { text: command.slice(start + 1, close), end: close + 1 };
}

function doubleQuoted(command: string, start: number): Scan | undefined {
  let text = '';
  let cursor = start + 1;
  while (cursor < command.length) {
    if (command[cursor] === '"') return { text, end: cursor + 1 };
    const escapes =
      command[cursor] === '\\' &&
      DOUBLE_QUOTE_ESCAPES.has(command[cursor + 1] ?? '');
    const charAt = escapes ? cursor + 1 : cursor;
    text += command[charAt];
    cursor = charAt + 1;
  }
  return undefined;
}

function escaped(command: string, start: number): Scan | undefined {
  if (start + 1 >= command.length) return undefined;
  return { text: command[start + 1], end: start + 2 };
}

const BRACE = /[{}]/;
const GLOB = /[*?[]/;

function plain(
  command: string,
  start: number,
  wordSoFar: string,
): Scan | undefined {
  const char = command[start];
  if (BRACE.test(char)) return undefined;
  const globCouldMatchAFlag = wordSoFar === '' || wordSoFar.startsWith('-');
  if (GLOB.test(char) && globCouldMatchAFlag) return undefined;
  const tildeExpands = wordSoFar === '' || /[=:]$/.test(wordSoFar);
  if (char === '~' && tildeExpands) return undefined;
  return { text: char, end: start + 1 };
}

const QUOTING_SCANNERS: Record<
  string,
  (command: string, start: number) => Scan | undefined
> = { "'": singleQuoted, '"': doubleQuoted, '\\': escaped };

export function shellWords(command: string): ShellWord[] {
  const words: ShellWord[] = [];
  let current: ShellWord | undefined;
  let index = 0;
  while (index < command.length) {
    const char = command[index];
    if (char === ' ' || char === '\t') {
      current = undefined;
      index++;
      continue;
    }
    const quoting = QUOTING_SCANNERS[char];
    const wordSoFar = current?.value ?? '';
    const scan = quoting
      ? quoting(command, index)
      : plain(command, index, wordSoFar);
    if (!scan) return [];
    if (!current) {
      current = { value: '', raw: '' };
      words.push(current);
    }
    if (!quoting && GLOB.test(char)) current.hasGlob = true;
    current.value += scan.text;
    current.raw += command.slice(index, scan.end);
    index = scan.end;
  }
  return words;
}
