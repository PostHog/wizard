/** The heading of the warning block a handoff report opens with when work is left. */
export const NEEDS_ATTENTION_HEADING = 'Needs your attention';

const BLOCK_START = new RegExp(`^\\s*>\\s*⚠.*${NEEDS_ATTENTION_HEADING}`);

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;

/** The bullets of a report's `> ⚠️ **Needs your attention**` block, or none. */
export function readNeedsAttention(markdown: string): string[] {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => BLOCK_START.test(line));
  if (start === -1) return [];
  const items: string[] = [];
  // Items are agent-written and printed raw to the terminal: drop escapes.
  const clean = (text: string) => text.replace(CONTROL_CHARS, '').trim();
  let open = false;
  for (const line of lines.slice(start + 1)) {
    const quoted = /^\s*>\s?(.*)$/.exec(line);
    if (!quoted) break;
    const bullet = /^\s*(?:[-*]|\d+\.)\s+(.*\S)/.exec(quoted[1]);
    const text = clean(bullet ? bullet[1] : quoted[1]);
    if (bullet) {
      open = text !== '';
      if (open) items.push(text);
    } else if (!text) {
      open = false;
    } else if (open) {
      // A bullet wrapped onto the next quoted line keeps its tail.
      items[items.length - 1] += ` ${text}`;
    }
  }
  return items;
}

/** `markdown` with `item` as the first bullet of its warning block, which is added under the H1 when missing. */
export function addNeedsAttention(markdown: string, item: string): string {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => BLOCK_START.test(line));
  if (start !== -1) {
    lines.splice(start + 1, 0, `> - ${item}`);
  } else {
    const at = lines.findIndex((line) => /^#\s/.test(line)) + 1;
    lines.splice(
      at,
      0,
      ...(at === 0 ? [] : ['']),
      `> ⚠️ **${NEEDS_ATTENTION_HEADING}**`,
      `> - ${item}`,
      // A blank line ends the quote, so the next paragraph isn't read as part of it.
      ...(lines[at]?.trim() ? [''] : []),
    );
  }
  return lines.join('\n');
}
