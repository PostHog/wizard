import { existsSync } from 'fs';
import path from 'path';
import { hasDeclaredDependency, type PackageJson } from '@utils/package-json';
import { tryGetPackageJson } from '@utils/setup-utils';
import type { WizardRunOptions } from '@utils/types';

/** The runtime a Node.js project runs on, as the framework variant names it. */
export enum JavaScriptNodeRuntime {
  BUN = 'bun',
}

// `bun src/index.ts`, `bun --watch …`, `bun run src/index.ts` or `bun build …`; not `bun install` or `bun run <script>`.
const BUN_RUNTIME_SCRIPT =
  /(?:^|[;&|]\s*)bun\s+(?:build\b|--(?:watch|hot|smol)\b|(?:run\s+)?\S+\.(?:[cm]?[jt]sx?))/;

/** Whether the project runs on Bun; a `bun.lock` alone only names the package manager. */
export function runsOnBun(
  installDir: string,
  packageJson: PackageJson,
): boolean {
  if (existsSync(path.join(installDir, 'bunfig.toml'))) return true;
  if (
    hasDeclaredDependency('@types/bun', packageJson) ||
    hasDeclaredDependency('bun-types', packageJson)
  ) {
    return true;
  }
  return Object.values(packageJson.scripts ?? {}).some(
    (script) => !!script && BUN_RUNTIME_SCRIPT.test(script),
  );
}

export async function detectJavaScriptNodeRuntime(
  options: Pick<WizardRunOptions, 'installDir'>,
): Promise<JavaScriptNodeRuntime | undefined> {
  const packageJson = await tryGetPackageJson(options);
  if (!packageJson) return undefined;
  return runsOnBun(options.installDir, packageJson)
    ? JavaScriptNodeRuntime.BUN
    : undefined;
}
