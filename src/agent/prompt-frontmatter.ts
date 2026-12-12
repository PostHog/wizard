/**
 * A prompt's frontmatter, read into raw fields. The schema is small (scalars,
 * inline `[a, b]` arrays and inline `{a: b}` maps), so a tiny reader covers it
 * without a YAML dependency. Each line is trimmed and loses an inline
 * `# comment`, and quotes around a value are dropped. The prompt loader and the
 * coded-models check read prompts through this one function.
 */
export function readPromptFrontmatter(text: string): {
  fields: Record<string, unknown>;
  body: string;
} {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const frontmatter = match ? match[1] : '';
  const body = (match ? match[2] : text).trim();

  const fields: Record<string, unknown> = {};
  for (const rawLine of frontmatter.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (!kv) continue;
    const [, key, raw] = kv;
    if (raw.startsWith('{') && raw.endsWith('}')) {
      // An inline map reads as its `key:value` pairs.
      fields[key] = raw
        .slice(1, -1)
        .split(',')
        .map((pair) =>
          pair
            .split(':')
            .map((part) => part.trim().replace(/^['"]|['"]$/g, ''))
            .join(':'),
        )
        .filter((pair) => pair !== '');
    } else if (raw.startsWith('[') && raw.endsWith(']')) {
      fields[key] = raw
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean);
    } else {
      fields[key] = raw.replace(/^['"]|['"]$/g, '');
    }
  }
  return { fields, body };
}
