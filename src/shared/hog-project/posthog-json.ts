/**
 * `posthog.json`, the committed file where hog, the PostHog command line,
 * reads which PostHog host and project a folder belongs to. The schema lives in
 * the PostHog monorepo at `hog/posthog.schema.json`.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

export const POSTHOG_JSON_FILE = 'posthog.json';

export const POSTHOG_JSON_SCHEMA_URL =
  'https://raw.githubusercontent.com/PostHog/posthog/master/hog/posthog.schema.json';

const DEFAULT_INDENT = 2;

// The whitespace in front of the first indented line: the file's own indentation.
const INDENTATION = /^([ \t]+)\S/m;

export type PostHogJsonProject = { host: string; projectId: number };

export type PostHogJsonWrite =
  | { path: string; status: 'created' | 'updated' | 'unchanged' }
  | { path: string; status: 'skipped'; reason: string };

/** The host as hog stores it: the origin and any path, without a trailing slash. */
export function normalizeHost(host: string): string {
  const url = new URL(host);
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== '..' &&
      !path.isAbsolute(relative))
  );
}

/** The closest `posthog.json` from `folder` up to its repository root, as hog finds it, or null. */
export function findPostHogJson(folder: string): string | null {
  for (let current = path.resolve(folder); ; ) {
    const candidate = path.join(current, POSTHOG_JSON_FILE);
    if (fs.existsSync(candidate)) return candidate;

    const parent = path.dirname(current);
    if (fs.existsSync(path.join(current, '.git')) || parent === current) {
      return null;
    }
    current = parent;
  }
}

function sameProject(
  raw: Record<string, unknown>,
  project: PostHogJsonProject,
): boolean {
  if (typeof raw.host !== 'string') return false;
  try {
    return (
      normalizeHost(raw.host) === project.host &&
      String(raw.projectId) === String(project.projectId)
    );
  } catch {
    return false;
  }
}

function format(original: string | undefined, raw: object): string {
  if (original === undefined) {
    return `${JSON.stringify(raw, null, DEFAULT_INDENT)}\n`;
  }
  const indent = INDENTATION.exec(original)?.[1] ?? DEFAULT_INDENT;
  return `${JSON.stringify(raw, null, indent)}${
    original.endsWith('\n') ? '\n' : ''
  }`;
}

/**
 * Record the project in the closest `posthog.json`, or create one in
 * `folder`. `$schema`, `host` and `projectId` come first, and every other key
 * and the file's indentation stay as written. A file that is not a JSON
 * object, or that links outside its folder, is left alone.
 */
export function writePostHogJson(
  folder: string,
  project: PostHogJsonProject,
): PostHogJsonWrite {
  const wanted = { ...project, host: normalizeHost(project.host) };
  const existing = findPostHogJson(folder);
  const file = existing ?? path.join(path.resolve(folder), POSTHOG_JSON_FILE);

  if (existing) {
    const target = fs.realpathSync(existing);
    if (!isInside(fs.realpathSync(path.dirname(existing)), target)) {
      return {
        path: existing,
        status: 'skipped',
        reason: 'it links to a file outside its folder',
      };
    }
  }

  const original = existing ? fs.readFileSync(existing, 'utf8') : undefined;
  let raw: Record<string, unknown> = {};
  if (original !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(original);
    } catch {
      return { path: file, status: 'skipped', reason: 'it is not valid JSON' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        path: file,
        status: 'skipped',
        reason: 'it is not a JSON object',
      };
    }
    raw = parsed as Record<string, unknown>;
    if (sameProject(raw, wanted)) return { path: file, status: 'unchanged' };
  }

  const next: Record<string, unknown> = {
    $schema: raw.$schema ?? POSTHOG_JSON_SCHEMA_URL,
    host: wanted.host,
    projectId: wanted.projectId,
  };
  for (const [key, value] of Object.entries(raw)) {
    if (!(key in next)) next[key] = value;
  }

  fs.writeFileSync(
    existing ? fs.realpathSync(existing) : file,
    format(original, next),
  );
  return { path: file, status: existing ? 'updated' : 'created' };
}
