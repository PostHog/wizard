/**
 * Builds the archive hog downloads to run the Wizard on its own Bun runtime: one JS bundle plus the
 * files the bundle reads from disk at run time (warlock's rules, two WASM files, the MCP adapter).
 * Run with Bun after `pnpm build`. Writes hog-archive/hog-wizard.zip and its sha256.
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
import { zipSync, type Zippable } from 'fflate';

const root = process.cwd();
const out = join(root, 'hog-archive');
const layout = join(out, 'layout');
rmSync(out, { recursive: true, force: true });
mkdirSync(layout, { recursive: true });

// pnpm keeps a package's dependencies next to it, so resolve each one from the package that uses it.
function findPackage(name: string, from: string): string {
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

async function bundle(options: Parameters<typeof Bun.build>[0]): Promise<void> {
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
const stubDevtools: Bun.BunPlugin = {
  name: 'stub-react-devtools-core',
  setup(build) {
    build.onResolve({ filter: /^react-devtools-core$/ }, () => ({
      path: devtoolsStub,
    }));
  },
};

await bundle({
  entrypoints: [join(root, 'dist', 'bin.js')],
  outdir: layout,
  external: ['@react-email/render'],
  plugins: [stubDevtools],
});
await bundle({
  entrypoints: [join(root, 'scripts', 'hog-archive', 'smoke-entry.no-jest.ts')],
  outdir: layout,
  naming: 'smoke.js',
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

function collect(dir: string, files: Zippable): Zippable {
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

const files = collect(layout, {});
const archive = zipSync(files, { level: 9 });
writeFileSync(join(out, 'hog-wizard.zip'), archive);
const sha256 = createHash('sha256').update(archive).digest('hex');
writeFileSync(
  join(out, 'hog-wizard.zip.sha256'),
  `${sha256}  hog-wizard.zip\n`,
);
console.log(
  `hog-wizard.zip: ${Object.keys(files).length} files, ${(
    archive.length / 1048576
  ).toFixed(1)} MB, sha256 ${sha256}`,
);
