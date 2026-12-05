/**
 * Builds the archive hog downloads to run the Wizard on its own Bun runtime,
 * and the manifest hog reads first. Run with Bun after `pnpm build`.
 *
 * The archive holds one JS bundle of main.ts (`wizard.js`, which exports `run`
 * and `listCommands`) plus the files the bundle reads from disk at run time:
 * warlock's rules, the YARA-X and QuickJS WASM files and the MCP adapter. The
 * manifest names the version, the archive's sha256 and the commands `run`
 * accepts. `--smoke` also bundles scripts/hog-archive/smoke-entry.no-jest.mjs,
 * outside the archive, for CI to copy next to an unpacked `wizard.js`.
 *
 * Writes hog-archive/posthog-wizard.zip and hog-archive/posthog-wizard.json.
 */
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { zipSync } from 'fflate';

/** Bumped when the archive's shape changes, so an older hog never runs an archive it cannot start. */
const LAYOUT = 1;
const ARCHIVE = 'posthog-wizard.zip';
const MANIFEST = 'posthog-wizard.json';
const ENTRY = 'wizard.js';

const root = process.cwd();
const out = join(root, 'hog-archive');
const layout = join(out, 'layout');
rmSync(out, { recursive: true, force: true });
mkdirSync(layout, { recursive: true });

// pnpm keeps a package's dependencies next to it, so each one resolves from the package that uses it.
function findPackage(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) {
      return realpathSync(candidate);
    }
    if (dirname(dir) === dir) {
      throw new Error(`Cannot find ${name} from ${from}`);
    }
  }
}

async function bundle(options) {
  const result = await Bun.build({ target: 'bun', ...options });
  for (const log of result.logs) {
    console.log(String(log));
  }
  if (!result.success) {
    throw new Error(`Bundling ${options.entrypoints.join(', ')} failed`);
  }
}

// Ink imports react-devtools-core only when DEV is set, but the bundler still has to resolve it.
const devtoolsStub = join(out, 'react-devtools-core-stub.cjs');
writeFileSync(
  devtoolsStub,
  'module.exports = { connectToDevTools() {}, initialize() {} };\n',
);
const stubDevtools = {
  name: 'stub-react-devtools-core',
  setup(build) {
    build.onResolve({ filter: /^react-devtools-core$/ }, () => ({
      path: devtoolsStub,
    }));
  },
};

await bundle({
  entrypoints: [join(root, 'dist', 'main.js')],
  outdir: layout,
  naming: ENTRY,
  // The email preview renderer pulls in a browser bundle the Wizard never runs.
  external: ['@react-email/render'],
  plugins: [stubDevtools],
});

// The Wizard loads the adapter through jiti at run time, so it ships pre-bundled beside the bundle.
const adapter = findPackage('pi-mcp-adapter', root);
const adapterOut = join(layout, 'node_modules', 'pi-mcp-adapter');
await bundle({ entrypoints: [join(adapter, 'index.ts')], outdir: adapterOut });
writeFileSync(
  join(adapterOut, 'package.json'),
  JSON.stringify({
    name: 'pi-mcp-adapter',
    type: 'module',
    main: 'index.js',
    exports: { '.': './index.js' },
  }),
);

const warlock = findPackage('@posthog/warlock', root);
cpSync(join(warlock, 'dist', 'scanner', 'rules'), join(layout, 'rules'), {
  recursive: true,
});

const yara = findPackage('@virustotal/yara-x', warlock);
const yaraOut = join(layout, 'node_modules', '@virustotal', 'yara-x');
mkdirSync(join(yaraOut, 'pkg'), { recursive: true });
cpSync(join(yara, 'package.json'), join(yaraOut, 'package.json'));
cpSync(
  join(yara, 'pkg', 'yara_x_js_bg.wasm'),
  join(yaraOut, 'pkg', 'yara_x_js_bg.wasm'),
);

const quickjs = findPackage(
  'quickjs-wasi',
  findPackage('@earendil-works/pi-codemode', root),
);
const quickjsOut = join(layout, 'node_modules', 'quickjs-wasi');
mkdirSync(quickjsOut, { recursive: true });
for (const file of ['package.json', 'quickjs.wasm']) {
  cpSync(join(quickjs, file), join(quickjsOut, file));
}

function collect(dir, files) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      collect(path, files);
    } else {
      files[relative(layout, path).split(sep).join('/')] = readFileSync(path);
    }
  }
  return files;
}

const archive = zipSync(collect(layout, {}), { level: 9 });
writeFileSync(join(out, ARCHIVE), archive);

// The list comes from the bundle itself, so it names exactly what the archive runs.
const { listCommands } = await import(pathToFileURL(join(layout, ENTRY)).href);
const { version } = JSON.parse(
  readFileSync(join(root, 'package.json'), 'utf8'),
);
const manifest = {
  version,
  layout: LAYOUT,
  archive: ARCHIVE,
  entry: ENTRY,
  size: archive.length,
  sha256: createHash('sha256').update(archive).digest('hex'),
  commands: await listCommands(),
};
writeFileSync(join(out, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);

if (process.argv.includes('--smoke')) {
  await bundle({
    entrypoints: [
      join(root, 'scripts', 'hog-archive', 'smoke-entry.no-jest.mjs'),
    ],
    outdir: out,
    naming: 'smoke.js',
  });
}

console.log(
  `${ARCHIVE}: ${(archive.length / 1048576).toFixed(1)} MB, ${
    manifest.commands.length
  } commands, sha256 ${manifest.sha256}`,
);
// The bundle's analytics client keeps a timer alive once loaded.
process.exit(0);
