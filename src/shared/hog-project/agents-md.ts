/**
 * The PostHog section in a project's `AGENTS.md` and `CLAUDE.md`, between the
 * markers hog, the PostHog command line, writes in `hog setup`. Both tools
 * replace what is between the markers and keep the rest of the file.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

export const AGENTS_MD_START = '<!-- posthog:setup:start -->';
export const AGENTS_MD_END = '<!-- posthog:setup:end -->';

const AGENTS_FILE = 'AGENTS.md';
const CLAUDE_FILE = 'CLAUDE.md';

// Claude Code reads CLAUDE.md, and a CLAUDE.md that imports AGENTS.md already shows the section.
const IMPORTS_AGENTS_MD = /(^|\s)@(\.\/)?AGENTS\.md(?![\w.-])/m;

export type AgentsMdWrite =
  | { path: string; status: 'created' | 'updated' | 'unchanged' }
  | { path: string; status: 'skipped'; reason: string };

/** The section's text: where the folder sends data, and the hog commands for PostHog work. */
export function agentsMdSection(project: {
  host: string;
  projectId: number;
}): string {
  return [
    '## PostHog',
    '',
    `This folder sends data to PostHog project ${project.projectId} on ${project.host}, set in \`posthog.json\`. Use hog, the PostHog command line, for PostHog work here. Run it as \`npx hog\` when it isn't installed.`,
    '',
    '- Checking metrics or answering product questions: `hog query run "<HogQL>"` (see `hog skills search query data` for how to write HogQL)',
    '- Adding or changing a PostHog product, such as events, feature flags or error tracking: `hog skills search <keywords>`, then `hog skills read <skill>`',
    '- Uploading source maps or symbols from CI without an API key: `hog ci setup --scope error_tracking:write`',
    '- Anything else: `hog --help`',
  ].join('\n');
}

function findBlock(text: string): { start: number; end: number } | undefined {
  const start = text.indexOf(AGENTS_MD_START);
  const end = start === -1 ? -1 : text.indexOf(AGENTS_MD_END, start);
  return start === -1 || end === -1
    ? undefined
    : { start, end: end + AGENTS_MD_END.length };
}

/** The file with the section in it, or null when the file has only one of the two markers. */
function withBlock(text: string, body: string): string | null {
  const block = `${AGENTS_MD_START}\n${body}\n${AGENTS_MD_END}`;
  const found = findBlock(text);
  if (found) {
    return `${text.slice(0, found.start)}${block}${text.slice(found.end)}`;
  }
  if (text.includes(AGENTS_MD_START) || text.includes(AGENTS_MD_END)) {
    return null;
  }
  if (text.trim() === '') return `${block}\n`;
  return `${text.replace(/\n*$/, '')}\n\n${block}\n`;
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative === '' ||
    (relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

/** Where a write to `file` lands: links inside the folder are followed, any other link is refused. */
function destination(
  root: string,
  file: string,
): { target: string } | { reason: string } {
  let target: string;
  try {
    target = fs.realpathSync(file);
  } catch {
    let linked = false;
    try {
      linked = fs.lstatSync(file).isSymbolicLink();
    } catch {
      // No file at all: it is created in the folder.
    }
    if (linked) return { reason: 'it links to a missing file' };
    target = path.join(root, path.basename(file));
  }

  if (!isInside(root, target)) {
    return { reason: 'it links to a file outside the folder' };
  }
  if (path.extname(target).toLowerCase() !== '.md') {
    return { reason: "it links to a file that isn't Markdown" };
  }
  return { target };
}

function readText(file: string): string | undefined {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function writeOne(
  file: string,
  target: string,
  before: string | undefined,
  body: string,
): AgentsMdWrite {
  const after = withBlock(before ?? '', body);
  if (after === null) {
    return {
      path: file,
      status: 'skipped',
      reason: `it has only one of the markers ${AGENTS_MD_START} and ${AGENTS_MD_END}`,
    };
  }
  if (after === before) return { path: file, status: 'unchanged' };

  fs.writeFileSync(target, after);
  return { path: file, status: before === undefined ? 'created' : 'updated' };
}

/**
 * Write the section to `AGENTS.md` in `folder`, creating the file when there
 * is none. A `CLAUDE.md` that exists gets it too, unless it imports
 * `AGENTS.md` and has no section of its own.
 */
export function writeAgentsMdSection(
  folder: string,
  body: string,
): AgentsMdWrite[] {
  const root = fs.realpathSync(folder);
  const agentsPath = path.join(folder, AGENTS_FILE);
  const claudePath = path.join(folder, CLAUDE_FILE);
  const written: AgentsMdWrite[] = [];

  const agents = destination(root, agentsPath);
  if ('reason' in agents) {
    written.push({
      path: agentsPath,
      status: 'skipped',
      reason: agents.reason,
    });
  } else {
    written.push(
      writeOne(agentsPath, agents.target, readText(agents.target), body),
    );
  }

  const claude = destination(root, claudePath);
  if ('reason' in claude) {
    written.push({
      path: claudePath,
      status: 'skipped',
      reason: claude.reason,
    });
    return written;
  }
  const text = readText(claude.target);
  if (
    text !== undefined &&
    (!IMPORTS_AGENTS_MD.test(text) || findBlock(text) !== undefined)
  ) {
    written.push(writeOne(claudePath, claude.target, text, body));
  }
  return written;
}
