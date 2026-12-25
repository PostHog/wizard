import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * A coding agent whose global instructions file the hog steering section can
 * be written into. A project's own AGENTS.md gets its PostHog section from a
 * setup run; this step only manages the per-user (global) instruction files.
 */
export interface CliSteeringTarget {
  id: string;
  name: string;
  /** Global agent instructions file the steering section is written to. */
  instructionsPath(): string;
  /** Whether the agent appears to be installed on this machine. */
  isDetected(): boolean;
}

const dirExists = (...segments: string[]): boolean => {
  try {
    return fs.existsSync(path.join(os.homedir(), ...segments));
  } catch {
    return false;
  }
};

export const CLI_STEERING_TARGETS: readonly CliSteeringTarget[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    instructionsPath: () => path.join(os.homedir(), '.claude', 'CLAUDE.md'),
    isDetected: () => dirExists('.claude'),
  },
  {
    id: 'codex',
    name: 'Codex',
    instructionsPath: () => path.join(os.homedir(), '.codex', 'AGENTS.md'),
    isDetected: () => dirExists('.codex'),
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    instructionsPath: () => path.join(os.homedir(), '.gemini', 'GEMINI.md'),
    isDetected: () => dirExists('.gemini'),
  },
];

export function findTarget(id: string): CliSteeringTarget | undefined {
  return CLI_STEERING_TARGETS.find((target) => target.id === id);
}

export function detectTargets(): CliSteeringTarget[] {
  return CLI_STEERING_TARGETS.filter((target) => target.isDetected());
}

export interface SteeringInstallResult {
  success: boolean;
  filePath: string;
  error?: string;
}

// Not the project section's markers: a global file steers every folder, connected or not.
export const STEERING_MARKERS = {
  start: '<!-- posthog:hog:start -->',
  end: '<!-- posthog:hog:end -->',
};

/** The text with the section between the markers in it, or null when the text has only one of the two markers. */
function withSection(text: string, body: string): string | null {
  const { start, end } = STEERING_MARKERS;
  const block = `${start}\n${body}\n${end}`;
  const from = text.indexOf(start);
  const to = from === -1 ? -1 : text.indexOf(end, from);
  if (from !== -1 && to !== -1) {
    return `${text.slice(0, from)}${block}${text.slice(to + end.length)}`;
  }
  if (text.includes(start) || text.includes(end)) return null;
  if (text.trim() === '') return `${block}\n`;
  return `${text.replace(/\n*$/, '')}\n\n${block}\n`;
}

export const STEERING_SECTION = [
  '## PostHog',
  '',
  "Use hog, the PostHog command line, for PostHog work. When it isn't installed, set up PostHog with https://posthog.com/install.sh.",
  '',
  '- Connecting a project to PostHog: `hog setup`',
  '- Checking metrics or answering product questions: pass the HogQL on stdin, as in `hog query run - < query.sql` (see `hog skills search query data` for how to write HogQL)',
  '- Adding or changing a PostHog product, such as events, feature flags or error tracking: `hog skills search <keywords>`, then `hog skills read <skill>`',
  '- Anything else: `hog --help`',
].join('\n');

/** Write or replace the hog steering section in a global instructions file, creating it when missing. */
export function installSteeringSnippet(
  filePath: string,
): SteeringInstallResult {
  try {
    const before = fs.existsSync(filePath)
      ? fs.readFileSync(filePath, 'utf8')
      : '';
    const after = withSection(before, STEERING_SECTION);
    if (after === null) {
      return {
        success: false,
        filePath,
        error: `it has only one of the ${STEERING_MARKERS.start} and ${STEERING_MARKERS.end} markers`,
      };
    }

    if (after !== before) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, after);
    }
    return { success: true, filePath };
  } catch (error) {
    return {
      success: false,
      filePath,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
