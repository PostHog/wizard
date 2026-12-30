import fs from 'fs';
import path from 'path';

const MAX_SYMLINK_HOPS = 40;

type ResolveStep = { resolved: string; danglingLinkTarget?: string };

function realPathIfExists(target: string): string | undefined {
  try {
    return fs.realpathSync(target);
  } catch {
    return undefined;
  }
}

function danglingLinkTarget(linkPath: string): string | undefined {
  try {
    if (!fs.lstatSync(linkPath).isSymbolicLink()) return undefined;
    return path.resolve(path.dirname(linkPath), fs.readlinkSync(linkPath));
  } catch {
    return undefined;
  }
}

function resolveOnce(target: string, canFollowLinks: boolean): ResolveStep {
  const direct = realPathIfExists(target);
  if (direct !== undefined) return { resolved: direct };
  const missing: string[] = [];
  for (let current = target; ; current = path.dirname(current)) {
    const linked = canFollowLinks ? danglingLinkTarget(current) : undefined;
    if (linked !== undefined) {
      return {
        resolved: target,
        danglingLinkTarget: path.join(linked, ...missing),
      };
    }
    const parent = path.dirname(current);
    if (parent === current) return { resolved: target };
    missing.unshift(path.basename(current));
    const realParent = realPathIfExists(parent);
    if (realParent !== undefined) {
      return { resolved: path.join(realParent, ...missing) };
    }
  }
}

export function resolveRealPath(target: string): string {
  let pending = target;
  for (let hop = 0; hop <= MAX_SYMLINK_HOPS; hop++) {
    const step = resolveOnce(pending, hop < MAX_SYMLINK_HOPS);
    if (step.danglingLinkTarget === undefined) return step.resolved;
    pending = step.danglingLinkTarget;
  }
  return pending;
}
