import { execFileSync } from 'node:child_process';
import * as os from 'node:os';
import { findTrustedCommand } from '@shared/trusted-command';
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

// Version managers pick an interpreter from these, so the project can't via direnv.
const VERSION_SELECTOR = /^(?:ASDF_|MISE_|RTX_|PYENV_VERSION$|PYENV_DIR$)/;

/**
 * The version of the user's own Python, as their shell outside the project
 * would run it. Never reflects a version the project pins.
 */
export function getPythonVersion(
  options: WizardRunOptions,
): string | undefined {
  // Shims resolve the version from the working directory, so run from home.
  const cwd = os.homedir();
  for (const name of ['python', 'python3']) {
    const command = findTrustedCommand(name, options.installDir);
    if (!command) continue;
    const env = Object.fromEntries(
      Object.entries(command.env).filter(
        ([key]) => !VERSION_SELECTOR.test(key),
      ),
    );
    try {
      return execFileSync(
        command.executable,
        [...command.prefixArgs, '--version'],
        { cwd, env: { ...env, PWD: cwd }, encoding: 'utf-8', timeout: 5000 },
      )
        .trim()
        .replace('Python ', '');
    } catch {
      continue;
    }
  }
  return undefined;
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
