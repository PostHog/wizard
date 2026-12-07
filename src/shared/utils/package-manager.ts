import * as fs from 'fs';
import * as path from 'path';
import { readFileHead } from './bounded-fs';
import { withProgress } from './telemetry';
import { analytics } from './analytics';
import type { WizardRunOptions } from './types';

type InstallDirOpt = Pick<WizardRunOptions, 'installDir'>;

export interface PackageManager {
  name: string;
  label: string;
  installCommand: string;
  buildCommand: string;
  /** Command the manager uses to execute a `package.json` script. */
  runScriptCommand: string;
  flags: string;
  detect: (opts: InstallDirOpt) => boolean;
}

function hasLockfile(installDir: string, file: string): boolean {
  return fs.existsSync(path.join(installDir, file));
}

function lockfileHeaderContains(
  installDir: string,
  file: string,
  needle: string,
): boolean {
  // Reads only the first 500 bytes of the lockfile.
  return (
    readFileHead(path.join(installDir, file), 500)?.includes(needle) ?? false
  );
}

export const BUN: PackageManager = {
  name: 'bun',
  label: 'Bun',
  installCommand: 'bun add',
  buildCommand: 'bun run build',
  runScriptCommand: 'bun run',
  flags: '',
  detect: ({ installDir }) =>
    hasLockfile(installDir, 'bun.lockb') || hasLockfile(installDir, 'bun.lock'),
};

export const YARN_V1: PackageManager = {
  name: 'yarn',
  label: 'Yarn V1',
  installCommand: 'yarn add',
  buildCommand: 'yarn build',
  runScriptCommand: 'yarn',
  flags: '--ignore-workspace-root-check',
  detect: ({ installDir }) =>
    lockfileHeaderContains(installDir, 'yarn.lock', 'yarn lockfile v1'),
};

/** YARN V2/3/4 */
export const YARN_V2: PackageManager = {
  name: 'yarn',
  label: 'Yarn V2/3/4',
  installCommand: 'yarn add',
  buildCommand: 'yarn build',
  runScriptCommand: 'yarn',
  flags: '',
  detect: ({ installDir }) =>
    lockfileHeaderContains(installDir, 'yarn.lock', '__metadata'),
};

export const PNPM: PackageManager = {
  name: 'pnpm',
  label: 'pnpm',
  installCommand: 'pnpm add',
  buildCommand: 'pnpm build',
  runScriptCommand: 'pnpm',
  flags: '--ignore-workspace-root-check',
  detect: ({ installDir }) => hasLockfile(installDir, 'pnpm-lock.yaml'),
};

export const NPM: PackageManager = {
  name: 'npm',
  label: 'npm',
  installCommand: 'npm add',
  buildCommand: 'npm run build',
  runScriptCommand: 'npm run',
  flags: '',
  detect: ({ installDir }) => hasLockfile(installDir, 'package-lock.json'),
};

// Expo is selected by upstream config (app.json / app.config.*) rather than
// a lockfile, so its detect always returns false here.
export const EXPO: PackageManager = {
  name: 'expo',
  label: 'Expo',
  installCommand: 'npx expo install',
  buildCommand: 'npx expo build',
  runScriptCommand: 'npx expo run',
  flags: '',
  detect: () => false,
};

export const packageManagers: PackageManager[] = [
  BUN,
  YARN_V1,
  YARN_V2,
  PNPM,
  NPM,
  EXPO,
];

export function detectAllPackageManagers({
  installDir,
}: InstallDirOpt): PackageManager[] {
  return withProgress('detect-package-manager', () => {
    const matches = packageManagers.filter((pm) => pm.detect({ installDir }));
    if (matches.length === 0) {
      analytics.setTag('package-manager', 'not-detected');
    }
    return matches;
  });
}

// ---------------------------------------------------------------------------
// The detector contract the agent's `detect_package_manager` tool calls
// ---------------------------------------------------------------------------

/** Structured package manager info the agent can act on */
export interface DetectedPackageManager {
  name: string;
  label: string;
  installCommand: string;
  runCommand?: string;
}

/** Result returned by every detector */
export interface PackageManagerInfo {
  detected: DetectedPackageManager[];
  primary: DetectedPackageManager | null;
  recommendation: string;
}

/** Signature each framework implements */
export type PackageManagerDetector = (
  installDir: string,
) => Promise<PackageManagerInfo>;

// ---------------------------------------------------------------------------
// Node.js helper
// ---------------------------------------------------------------------------

function serializeNodePM(pm: PackageManager): DetectedPackageManager {
  return {
    name: pm.name,
    label: pm.label,
    installCommand: pm.installCommand,
    runCommand: pm.runScriptCommand,
  };
}

/** The directories above installDir, up to its repository root. None outside a repository. */
function ancestorsUpToRepoRoot(installDir: string): string[] {
  const ancestors: string[] = [];
  let dir = path.resolve(installDir);
  while (!fs.existsSync(path.join(dir, '.git'))) {
    const parent = path.dirname(dir);
    if (parent === dir) return [];
    ancestors.push(parent);
    dir = parent;
  }
  return ancestors;
}

/**
 * Without a lockfile in installDir: what a pnpm-built node_modules, then a
 * workspace root's lockfile, say. npm crashes on a pnpm-built node_modules.
 */
function inferNodePackageManager(
  installDir: string,
): { manager: PackageManager; reason: string } | undefined {
  if (fs.existsSync(path.join(installDir, 'node_modules', '.modules.yaml'))) {
    return { manager: PNPM, reason: 'pnpm installed node_modules' };
  }
  for (const dir of ancestorsUpToRepoRoot(installDir)) {
    const manager = packageManagers.find((pm) =>
      pm.detect({ installDir: dir }),
    );
    if (manager) {
      return { manager, reason: `the workspace lockfile is in ${dir}` };
    }
  }
  return undefined;
}

/** The project's package manager: its lockfile, then what `inferNodePackageManager` finds, then npm. */
export function nodePackageManagerFor(installDir: string): PackageManager {
  return (
    detectAllPackageManagers({ installDir })[0] ??
    inferNodePackageManager(installDir)?.manager ??
    NPM
  );
}

/**
 * Detect Node.js package managers via lockfiles.
 * Wraps detectAllPackageManagers() above.
 */
export function detectNodePackageManagers(
  installDir: string,
): Promise<PackageManagerInfo> {
  const detected = detectAllPackageManagers({ installDir }).map(
    serializeNodePM,
  );

  if (detected.length === 0) {
    const inferred = inferNodePackageManager(installDir);
    if (inferred) {
      const primary = serializeNodePM(inferred.manager);
      return Promise.resolve({
        detected: [primary],
        primary,
        recommendation: `No lockfile here, but ${inferred.reason}. Use ${primary.label} (${primary.installCommand}).`,
      });
    }
    return Promise.resolve({
      detected: [],
      primary: null,
      recommendation: 'No lockfile found. Default to npm (npm add, npm run).',
    });
  }

  const primary = detected[0];
  return Promise.resolve({
    detected,
    primary,
    recommendation:
      detected.length === 1
        ? `Use ${primary.label} (${primary.installCommand}).`
        : `Multiple package managers detected. Prefer ${primary.label} (${primary.installCommand}).`,
  });
}
