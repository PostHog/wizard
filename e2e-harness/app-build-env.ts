import fs from 'fs';
import { join } from 'path';

const HOST_KEYS = ['PATH', 'HOME', 'TMPDIR', 'LANG'] as const;

export function appBuildEnv(
  root: string,
  host: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { CI: 'true' };
  for (const key of HOST_KEYS) {
    if (host[key] !== undefined) env[key] = host[key];
  }
  for (const name of ['.env.local', '.env']) {
    try {
      for (const line of fs
        .readFileSync(join(root, name), 'utf8')
        .split('\n')) {
        const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
        if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    } catch {
      /* no env file of this name */
    }
  }
  return env;
}
