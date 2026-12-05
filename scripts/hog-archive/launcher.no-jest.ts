/**
 * Stands in for hog: a Bun-compiled binary that unzips the archive with fflate and imports the bundle
 * in its own process, the way `hog setup` will.
 *   launcher unpack <zip> <dir>
 *   launcher run <entry.js> [args]       imports a file URL
 *   launcher run-raw <entry.js> [args]   imports the plain path
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { unzipSync } from 'fflate';

const [command, ...rest] = process.argv.slice(2);

if (command === 'unpack') {
  const [archive, target] = rest;
  const files = unzipSync(readFileSync(archive));
  for (const [name, bytes] of Object.entries(files)) {
    if (name.endsWith('/')) {
      continue;
    }
    const path = join(target, ...name.split('/'));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }
  console.log(`unpacked ${Object.keys(files).length} files into ${target}`);
} else if (command === 'run' || command === 'run-raw') {
  const [entry, ...args] = rest;
  const path = resolve(entry);
  process.argv = [process.argv[0]!, path, ...args];
  await import(command === 'run' ? pathToFileURL(path).href : path);
} else {
  console.error(
    'usage: launcher unpack <zip> <dir> | run <entry> [args] | run-raw <entry> [args]',
  );
  process.exit(2);
}
