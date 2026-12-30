/** Builds the Go TUI from `tui-go/`, for runs from a checkout. */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { goTuiError } from './error.js';

/** The path of an up-to-date binary. Go's build cache makes an unchanged one quick. */
export function buildGoTui(): string {
  const source = findSource(dirname(fileURLToPath(import.meta.url)));
  if (!source) {
    fail(
      'The Go TUI is built from tui-go/, which this copy of the Wizard does not have.',
    );
  }
  const exe = process.platform === 'win32' ? '.exe' : '';
  const binary = join(source, 'bin', `wizard-tui${exe}`);
  if (!existsSync(binary)) process.stderr.write('Building the Go TUI…\n');
  const build = spawnSync('go', ['build', '-o', binary, '.'], {
    cwd: source,
    encoding: 'utf8',
    env: { ...process.env, CGO_ENABLED: '0' },
  });
  if (build.error) {
    fail(
      `The Go TUI needs Go to build it (https://go.dev/dl): ${build.error.message}.`,
    );
  }
  if (build.status !== 0) {
    fail(`The Go TUI did not build:\n${build.stderr}`);
  }
  return binary;
}

/** Say it before throwing: no screen is up yet, and the CLI prints only an error's machine-readable line. */
function fail(message: string): never {
  const error = goTuiError(message);
  process.stderr.write(`\n\x1b[1;91m✖ ${error.message}\x1b[0m\n\n`);
  throw error;
}

/** `tui-go/` in `dir` or the nearest folder above it. */
function findSource(dir: string): string | null {
  const source = join(dir, 'tui-go');
  if (existsSync(join(source, 'go.mod'))) return source;
  const parent = dirname(dir);
  return parent === dir ? null : findSource(parent);
}
