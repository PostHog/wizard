import fs from 'fs';
import path from 'path';

const MAX_SYMLINK_HOPS = 40;
const SEPARATOR = path.sep === '\\' ? /[\\/]+/ : /\/+/;

function readLink(linkPath: string): string | undefined {
  try {
    return fs.readlinkSync(linkPath);
  } catch {
    return undefined;
  }
}

export function realPathOf(target: string, p: typeof path = path): string {
  const missing: string[] = [];
  for (let dir = target; ; dir = p.dirname(dir)) {
    try {
      return p.join(fs.realpathSync.native(dir), ...missing);
    } catch {
      if (p.dirname(dir) === dir) return target;
      missing.unshift(p.basename(dir));
    }
  }
}

export function resolveRealPath(target: string): string {
  const absolute = path.resolve(target);
  let real = path.parse(absolute).root;
  const pending = absolute.slice(real.length).split(SEPARATOR);
  let hops = 0;
  while (pending.length > 0) {
    const part = pending.shift();
    if (!part || part === '.') continue;
    if (part === '..') {
      real = path.dirname(real);
      continue;
    }
    const next = path.join(real, part);
    const link = readLink(next);
    if (link === undefined) {
      real = next;
      continue;
    }
    if (++hops > MAX_SYMLINK_HOPS) {
      throw new Error(`Too many symlinks resolving ${target}`);
    }
    const linkRoot = path.parse(link).root;
    if (linkRoot) real = path.resolve(real, linkRoot);
    pending.unshift(...link.slice(linkRoot.length).split(SEPARATOR));
  }
  return realPathOf(real);
}

export function pathOrRealPathMatches(
  target: string,
  matches: (candidate: string) => boolean,
): boolean {
  if (matches(target)) return true;
  try {
    return matches(resolveRealPath(target));
  } catch {
    return true;
  }
}
