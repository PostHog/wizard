/**
 * Stands in for hog in CI: a Bun-compiled binary that checks and unzips the
 * archive with fflate, then imports the bundle and awaits `run` in its own
 * process, as `hog setup` will.
 *
 *   launcher unpack <manifest.json> <zip> <dir>
 *   launcher run <dir> [wizard args]   prints the code run resolves, then exits with it
 *   launcher script <file.js>          imports a script, such as smoke.js
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { unzipSync } from 'fflate';

const [command, ...rest] = process.argv.slice(2);

if (command === 'unpack') {
  const [manifestPath, archivePath, target] = rest;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const archive = readFileSync(archivePath);
  const sha256 = createHash('sha256').update(archive).digest('hex');
  if (sha256 !== manifest.sha256) {
    console.error(
      `sha256 ${sha256} does not match the manifest's ${manifest.sha256}`,
    );
    process.exit(1);
  }
  const files = unzipSync(archive);
  for (const [name, bytes] of Object.entries(files)) {
    if (name.endsWith('/')) continue;
    const path = join(target, ...name.split('/'));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }
  console.log(`unpacked ${Object.keys(files).length} files into ${target}`);
} else if (command === 'run') {
  const [dir, ...args] = rest;
  const { run } = await import(pathToFileURL(resolve(dir, 'wizard.js')).href);
  const code = await run(args, {
    launcher: { name: 'hog', command: 'hog wizard', runId: 'archive-smoke' },
  });
  // Printed by the launcher after run settles: the Wizard left the process running.
  console.log(`wizard resolved ${code}`);
  process.exit(code);
} else if (command === 'script') {
  await import(pathToFileURL(resolve(rest[0])).href);
} else {
  console.error(
    'usage: launcher unpack <manifest> <zip> <dir> | run <dir> [args] | script <file>',
  );
  process.exit(2);
}
