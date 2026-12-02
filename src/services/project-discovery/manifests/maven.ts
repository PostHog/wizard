const MAVEN_COORDINATE =
  /['"]([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+)(?::([^'"\s]*))?['"]/g;
const GRADLE_MAP_NOTATION =
  /group\s*[:=]\s*['"]([^'"]+)['"]\s*,\s*name\s*[:=]\s*['"]([^'"]+)['"](?:\s*,\s*version\s*[:=]\s*['"]([^'"]*)['"])?/g;

/** Versions by `group:artifact` coordinate from `build.gradle` or `build.gradle.kts`. */
export function parseGradleBuild(content: string): Record<string, string> {
  const coordinates: Record<string, string> = {};
  for (const m of content.matchAll(MAVEN_COORDINATE)) {
    coordinates[`${m[1]}:${m[2]}`] = m[3] ?? '';
  }
  for (const m of content.matchAll(GRADLE_MAP_NOTATION)) {
    coordinates[`${m[1]}:${m[2]}`] ||= m[3] ?? '';
  }
  return coordinates;
}

/** Versions by `group:artifact` coordinate from a Gradle version catalog (`libs.versions.toml`), resolving inline `version` and `[versions]` `version.ref`. */
export function parseGradleVersionCatalog(
  content: string,
): Record<string, string> {
  const normalized = content.replace(/\r/g, '');
  const versions: Record<string, string> = {};
  const versionsHeader = /^\[versions\][ \t]*(?:#.*)?$/m.exec(normalized);
  if (versionsHeader) {
    const rest = normalized.slice(
      versionsHeader.index + versionsHeader[0].length,
    );
    const next = /^\[/m.exec(rest);
    const body = next ? rest.slice(0, next.index) : rest;
    for (const m of body.matchAll(
      /^[ \t]*([A-Za-z0-9_.-]+)[ \t]*=[ \t]*['"]([^'"]*)['"]/gm,
    )) {
      versions[m[1]] = m[2];
    }
  }

  const resolveVersion = (attrs: string): string => {
    const ref = /\bversion\.ref[ \t]*=[ \t]*['"]([^'"]+)['"]/.exec(attrs);
    if (ref) return versions[ref[1]] ?? '';
    const direct = /\bversion[ \t]*=[ \t]*['"]([^'"]*)['"]/.exec(attrs);
    if (direct) return direct[1];
    return '';
  };

  const coordinates: Record<string, string> = {};
  for (const line of normalized.split('\n')) {
    const inline =
      /^[ \t]*[A-Za-z0-9_.-]+[ \t]*=[ \t]*\{(.+)\}[ \t]*(?:#.*)?$/s.exec(line);
    if (inline) {
      const attrs = inline[1];
      const mod = /\bmodule[ \t]*=[ \t]*['"]([^'":]+):([^'":]+)['"]/.exec(
        attrs,
      );
      if (mod) {
        coordinates[`${mod[1]}:${mod[2]}`] = resolveVersion(attrs);
        continue;
      }
      const grp = /\bgroup[ \t]*[:=][ \t]*['"]([^'"]+)['"]/.exec(attrs);
      const name = /\bname[ \t]*[:=][ \t]*['"]([^'"]+)['"]/.exec(attrs);
      if (grp && name) {
        coordinates[`${grp[1]}:${name[1]}`] = resolveVersion(attrs);
      }
      continue;
    }
    // Plain string form: `sentry = "io.sentry:sentry:7.0.0"`.
    const plain =
      /^[ \t]*[A-Za-z0-9_.-]+[ \t]*=[ \t]*['"]([^'":\s]+):([^'":\s]+):([^'"]*)['"]/.exec(
        line,
      );
    if (plain) {
      coordinates[`${plain[1]}:${plain[2]}`] = plain[3];
    }
  }
  return coordinates;
}

/**
 * Versions by `groupId:artifactId` for each `<dependency>` in a `pom.xml`. Split on the
 * opening tag rather than matched lazily, which would rescan the rest of the
 * file for every unclosed `<dependency>`.
 */
export function parsePomXml(content: string): Record<string, string> {
  const coordinates: Record<string, string> = {};
  for (const piece of content.split('<dependency>').slice(1)) {
    const close = piece.indexOf('</dependency>');
    if (close === -1) continue;
    const block = piece.slice(0, close);
    const group = /<groupId>\s*([^<\s]+)\s*<\/groupId>/.exec(block);
    const artifact = /<artifactId>\s*([^<\s]+)\s*<\/artifactId>/.exec(block);
    const version = /<version>\s*([^<\s]+)\s*<\/version>/.exec(block);
    if (group && artifact) {
      coordinates[`${group[1]}:${artifact[1]}`] = version?.[1] ?? '';
    }
  }
  return coordinates;
}
