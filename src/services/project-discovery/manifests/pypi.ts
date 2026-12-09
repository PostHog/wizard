import { tomlArrayStrings } from '../toml';

// PyPI normalizes `_` to `-` and is case-insensitive.
function normalizePyName(name: string): string {
  return name.toLowerCase().replace(/_/g, '-');
}

/** A PEP 508 distribution name. */
const PY_NAME = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i;
/** A wheel or source archive's file name, which pip reads as a path, not a name. */
const ARCHIVE = /\.(?:whl|zip|tgz|tar\.gz|tar\.bz2|tar\.xz)$/i;
/** A PEP 440 release with an optional pre, post or dev part. */
const RELEASE = /^\d+(?:\.\d+)*(?:(?:a|b|rc|\.post|\.dev)\d+)*$/i;

/** The version a direct reference's wheel or source archive names, as `==<version>`, or empty. Nothing else of the URL is kept. */
function archiveVersion(url: string): string {
  const file = url.split(/[?#]/)[0].split('/').at(-1) ?? '';
  const version = file.endsWith('.whl')
    ? file.split('-').at(1)
    : /-([^-]+)\.(?:zip|tgz|tar\.gz|tar\.bz2|tar\.xz)$/i.exec(file)?.[1];
  return version && RELEASE.test(version) ? `==${version}` : '';
}

/** A PEP 508 requirement as name and specifier: `posthog[sentry]>=7.40,<8; python_version>"3"` is `posthog`, `>=7.40,<8`. */
function requirement(spec: string): Array<[string, string]> {
  const bare = spec
    .replace(/\[[^\]\n]{0,200}\]/, '')
    .split(';')[0]
    .trim();
  const name = bare.split(/[<>=!~@\s]/)[0];
  // A bare URL, path or archive file is no package name, and a URL can hold a credential.
  if (!PY_NAME.test(name) || ARCHIVE.test(name)) return [];
  const specifier = bare.slice(name.length).trim();
  // A direct reference keeps only the version its file names, never its URL.
  return [
    [
      normalizePyName(name),
      specifier.startsWith('@')
        ? archiveVersion(specifier.slice(1))
        : specifier,
    ],
  ];
}

/** Lines as pip reads them: a line that ends in a backslash, unless it is a comment, joins the next. */
function joinContinuations(content: string): string[] {
  const lines: string[] = [];
  let pending = '';
  for (const line of content.split(/\r?\n/)) {
    if (line.endsWith('\\') && !line.trimStart().startsWith('#')) {
      pending += line.slice(0, -1);
      continue;
    }
    lines.push(pending + line);
    pending = '';
  }
  if (pending) lines.push(pending);
  return lines;
}

export function parseRequirementsTxt(content: string): Record<string, string> {
  return Object.fromEntries(
    joinContinuations(content)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#') && !line.startsWith('-'))
      // A pip option on the line, such as `--hash`, is no part of the version; one whitespace character keeps the match linear.
      .map((line) => line.split(/\s--[a-z]/, 1)[0])
      .flatMap(requirement),
  );
}

// Pragmatic, not a full TOML parser — only the dep shapes we care about.
export function parsePyprojectToml(content: string): Record<string, string> {
  const deps: Array<[string, string]> = [];

  for (const header of content.matchAll(/dependencies\s*=\s*\[/g)) {
    const start = (header.index ?? 0) + header[0].length;
    for (const depSpec of tomlArrayStrings(content, start)) {
      deps.push(...requirement(depSpec));
    }
  }

  const poetrySectionRe =
    /\[tool\.poetry\.(?:dev-dependencies|dependencies|group\.[^.\]]+\.dependencies)\]([\s\S]*?)(?=\n\[|$)/g;
  for (const sectionMatch of content.matchAll(poetrySectionRe)) {
    const sectionBody = sectionMatch[1];
    deps.push(...extractTomlSectionKeys(sectionBody, { skip: ['python'] }));
  }

  return Object.fromEntries(deps);
}

export function parsePipfile(content: string): Record<string, string> {
  const deps: Array<[string, string]> = [];
  const sectionRe = /\[(packages|dev-packages)\]([\s\S]*?)(?=\n\[|$)/g;
  for (const sectionMatch of content.matchAll(sectionRe)) {
    const sectionBody = sectionMatch[2];
    deps.push(...extractTomlSectionKeys(sectionBody));
  }
  return Object.fromEntries(deps);
}

/** `name = "^1.2"` and `name = { version = "^1.2" }` entries as name and version. */
function extractTomlSectionKeys(
  sectionBody: string,
  opts: { skip?: string[] } = {},
): Array<[string, string]> {
  const skipNames = new Set(opts.skip ?? []);
  const deps: Array<[string, string]> = [];
  for (const line of sectionBody.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const equalsIndex = trimmed.indexOf('=');
    if (equalsIndex <= 0) continue;
    const name = trimmed.slice(0, equalsIndex).trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(name)) continue;
    if (skipNames.has(name.toLowerCase())) continue;
    const value = trimmed.slice(equalsIndex + 1);
    const version =
      /^\s*["']([^"']*)["']/.exec(value)?.[1] ??
      /\bversion\s*=\s*["']([^"']*)["']/.exec(value)?.[1] ??
      '';
    deps.push([normalizePyName(name), version]);
  }
  return deps;
}
