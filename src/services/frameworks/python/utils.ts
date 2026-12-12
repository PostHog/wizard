import * as fs from 'node:fs';
import * as path from 'node:path';
import { coerce, gt, lt, type SemVer } from 'semver';
import { readProjectFile } from '@utils/bounded-fs';
import type { WizardRunOptions } from '@utils/types';

export enum PythonPackageManager {
  UV = 'uv',
  POETRY = 'poetry',
  PDM = 'pdm',
  HATCH = 'hatch',
  RYE = 'rye',
  PIPENV = 'pipenv',
  CONDA = 'conda',
  PIP = 'pip',
  UNKNOWN = 'unknown',
}

// Digits and dots only, so `path:`, `/` and `..` never pass (pyenv
// CVE-2022-35861). Up to four digits a part keeps every value inside semver's
// range; leading zeros drop, as in PEP 440 (`3.07` is `3.7`).
const VERSION = /^\d{1,4}(?:\.\d{1,4}){0,2}$/;

const normalize = (value: string | undefined): string | undefined => {
  const version = value?.trim();
  return version && VERSION.test(version)
    ? version.split('.').map(Number).join('.')
    : undefined;
};

/** A pinned version names a major and minor: a bare `3` names no version. */
const plain = (value: string | undefined): string | undefined => {
  const version = normalize(value);
  return version?.includes('.') ? version : undefined;
};

/** A version file in the project, or '' when missing or a symlink, which could point outside the project. */
function readVersionFile(installDir: string, name: string): string {
  const file = path.join(installDir, name);
  try {
    if (!fs.lstatSync(file).isFile()) return '';
  } catch {
    return '';
  }
  return readProjectFile(file) ?? '';
}

/** The string value of `key` in the TOML table `[table]`, or undefined. */
function tomlString(
  content: string,
  table: string,
  key: string,
): string | undefined {
  const header = new RegExp(
    `^[ \\t]*\\[[ \\t]*${table}[ \\t]*\\][ \\t]*(?:#.*)?$`,
    'm',
  ).exec(content);
  if (!header) return undefined;
  const rest = content.slice(header.index + header[0].length);
  // TOML allows indented table headers.
  const next = /^[ \t]*\[/m.exec(rest);
  const body = next ? rest.slice(0, next.index) : rest;
  return new RegExp(
    `^[ \\t]*${key}[ \\t]*=[ \\t]*["']([^"'\\n]*)["']`,
    'm',
  ).exec(body)?.[1];
}

/** The highest lower bound in a PEP 440 specifier such as `>=3.8,<4`, or undefined when it has none. */
function specifierFloor(specifier: string): string | undefined {
  let floor: string | undefined;
  let highest: SemVer | null = null;
  for (const clause of specifier.split(',')) {
    const match =
      /^\s*(?:>=|>|==|===|~=)\s*(\d+(?:\.\d+){0,2})(?:\.\*)?\s*$/.exec(clause);
    const version = normalize(match?.[1]);
    const parsed = coerce(version);
    if (parsed && (!highest || gt(parsed, highest))) {
      floor = version;
      highest = parsed;
    }
  }
  return floor;
}

/**
 * The Python version the project pins, read from files and never by running an
 * interpreter: `.python-version`, `runtime.txt`, then `python_version` in
 * `Pipfile`. Undefined when none pins a major and minor.
 */
export function getPinnedPythonVersion(
  options: Pick<WizardRunOptions, 'installDir'>,
): string | undefined {
  const read = (name: string) => readVersionFile(options.installDir, name);
  return (
    plain(read('.python-version').split('\n')[0]) ??
    plain(/^python-(.*)$/.exec(read('runtime.txt').trim())?.[1]) ??
    plain(tomlString(read('Pipfile'), 'requires', 'python_version'))
  );
}

/**
 * A warning when nothing pins a version and the `requires-python` floor in
 * `pyproject.toml` is below `minimum`. A floor says what a project supports,
 * not what it runs, so it never blocks.
 */
export function getPythonFloorWarning(
  options: Pick<WizardRunOptions, 'installDir'>,
  minimum: string,
): string | undefined {
  if (getPinnedPythonVersion(options)) return undefined;
  const pyproject = readVersionFile(options.installDir, 'pyproject.toml');
  const floor = specifierFloor(
    tomlString(pyproject, 'project', 'requires-python') ?? '',
  );
  const parsed = coerce(floor);
  if (!floor || !parsed || !lt(parsed, minimum)) return undefined;
  return `pyproject.toml requires-python allows Python ${floor}, but PostHog needs ${minimum} or later. Continuing, since no .python-version, runtime.txt or Pipfile pins a version.`;
}

/**
 * Bucket Python version for analytics (e.g., "3.11.x" -> "3.11")
 */
export function getPythonVersionBucket(version: string): string {
  const match = version.match(/^(\d+\.\d+)/);
  return match ? match[1] : version;
}

/**
 * Detect which package manager the project uses
 */
export async function detectPackageManager(
  options: WizardRunOptions,
): Promise<PythonPackageManager> {
  const { installDir } = options;
  const fs = await import('node:fs');
  const path = await import('node:path');

  // Check for uv (uv.lock)
  if (fs.existsSync(path.join(installDir, 'uv.lock'))) {
    return PythonPackageManager.UV;
  }

  // Check pyproject.toml for various tools
  if (fs.existsSync(path.join(installDir, 'pyproject.toml'))) {
    try {
      const content = fs.readFileSync(
        path.join(installDir, 'pyproject.toml'),
        'utf-8',
      );

      // Check for Poetry
      if (content.includes('[tool.poetry]')) {
        return PythonPackageManager.POETRY;
      }

      // Check for PDM
      if (content.includes('[tool.pdm]')) {
        return PythonPackageManager.PDM;
      }

      // Check for Hatch
      if (content.includes('[tool.hatch]')) {
        return PythonPackageManager.HATCH;
      }

      // Check for Rye
      if (content.includes('[tool.rye]')) {
        return PythonPackageManager.RYE;
      }
    } catch {
      // Continue checking
    }
  }

  // Check for Poetry lock file
  if (fs.existsSync(path.join(installDir, 'poetry.lock'))) {
    return PythonPackageManager.POETRY;
  }

  // Check for PDM lock file
  if (fs.existsSync(path.join(installDir, 'pdm.lock'))) {
    return PythonPackageManager.PDM;
  }

  // Check for Pipenv (Pipfile or Pipfile.lock)
  if (
    fs.existsSync(path.join(installDir, 'Pipfile')) ||
    fs.existsSync(path.join(installDir, 'Pipfile.lock'))
  ) {
    return PythonPackageManager.PIPENV;
  }

  // Check for Conda (environment.yml or environment.yaml)
  if (
    fs.existsSync(path.join(installDir, 'environment.yml')) ||
    fs.existsSync(path.join(installDir, 'environment.yaml'))
  ) {
    return PythonPackageManager.CONDA;
  }

  // Check for pip (requirements.txt, setup.py, setup.cfg, or pyproject.toml)
  if (
    fs.existsSync(path.join(installDir, 'requirements.txt')) ||
    fs.existsSync(path.join(installDir, 'setup.py')) ||
    fs.existsSync(path.join(installDir, 'setup.cfg')) ||
    fs.existsSync(path.join(installDir, 'pyproject.toml'))
  ) {
    return PythonPackageManager.PIP;
  }

  // Check for requirements directory
  try {
    const requirementsDir = path.join(installDir, 'requirements');
    if (
      fs.existsSync(requirementsDir) &&
      fs.statSync(requirementsDir).isDirectory()
    ) {
      const files = fs.readdirSync(requirementsDir);
      if (files.some((f) => f.endsWith('.txt'))) {
        return PythonPackageManager.PIP;
      }
    }
  } catch {
    // Continue
  }

  return PythonPackageManager.UNKNOWN;
}

/**
 * Get package manager display name
 */
export function getPackageManagerName(
  packageManager: PythonPackageManager,
): string {
  switch (packageManager) {
    case PythonPackageManager.UV:
      return 'uv';
    case PythonPackageManager.POETRY:
      return 'Poetry';
    case PythonPackageManager.PDM:
      return 'PDM';
    case PythonPackageManager.HATCH:
      return 'Hatch';
    case PythonPackageManager.RYE:
      return 'Rye';
    case PythonPackageManager.PIPENV:
      return 'Pipenv';
    case PythonPackageManager.CONDA:
      return 'Conda';
    case PythonPackageManager.PIP:
      return 'pip';
    case PythonPackageManager.UNKNOWN:
      return 'unknown';
  }
}
