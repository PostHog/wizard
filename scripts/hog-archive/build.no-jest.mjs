/**
 * Builds the archive hog downloads to run the Wizard on its own Bun runtime,
 * and the manifest hog reads first. Run with Bun after `pnpm build`.
 *
 * The archive holds one JS bundle of main.ts (`wizard.js`, which exports `run`
 * and `listCommands`) plus the files the bundle reads from disk at run time:
 * warlock's rules, the YARA-X, QuickJS and photon WASM files, opn's xdg-open
 * script and the MCP adapter. The build fails when a bundle still names a path
 * on the build machine. The manifest names the version, the archive's sha256
 * and the commands `run` accepts. `--smoke` also bundles
 * scripts/hog-archive/smoke-entry.no-jest.mjs, outside the archive, for CI to
 * copy next to an unpacked `wizard.js`.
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
import { dirname, join, sep } from 'node:path';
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
  return result;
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

// Bun inlines a bundled CommonJS file's __dirname as the build machine's path,
// so a package that reads a file beside it reads it from the bundle's folder
// instead, where the layout puts a copy. `import.meta.dirname` stays a run-time
// value: the folder of the bundle file the package lands in.
const siblingFiles = [
  {
    name: '@silvia-odwyer/photon-node',
    from: findPackage('@earendil-works/pi-coding-agent', root),
    sibling: 'photon_rs_bg.wasm',
    file: /[\\/]@silvia-odwyer[\\/]photon-node[\\/]photon_rs\.js$/,
    find: "join(__dirname, 'photon_rs_bg.wasm')",
    replace: "join(import.meta.dirname, 'photon_rs_bg.wasm')",
  },
  {
    name: 'opn',
    from: root,
    sibling: 'xdg-open',
    file: /[\\/]opn[\\/]index\.js$/,
    // opn's own script, as under npx: a spawn of a missing system xdg-open
    // throws in Bun. An archive keeps no executable bit, so the shell runs it.
    find: "cmd = useSystemXdgOpen ? 'xdg-open' : path.join(__dirname, 'xdg-open');",
    replace: [
      "cmd = useSystemXdgOpen ? 'xdg-open' : 'sh';",
      "if (!useSystemXdgOpen) args.push(path.join(import.meta.dirname, 'xdg-open'));",
    ].join('\n'),
  },
];
for (const { name, from, sibling } of siblingFiles) {
  cpSync(join(findPackage(name, from), sibling), join(layout, sibling));
}

const readSiblingsFromBundle = {
  name: 'read-siblings-from-bundle',
  setup(build) {
    for (const { file, find, replace } of siblingFiles) {
      build.onLoad({ filter: file }, ({ path }) => {
        const source = readFileSync(path, 'utf8');
        if (!source.includes(find)) {
          throw new Error(`${path} no longer contains: ${find}`);
        }
        return { contents: source.replace(find, replace), loader: 'js' };
      });
    }
  },
};

/** Fail when a bundle still names a path on this machine, which no user's machine has. */
function assertNoBuildPaths(bundlePath) {
  const contents = readFileSync(bundlePath, 'utf8');
  const roots = new Set([root, realpathSync(root)]);
  // A Windows path can land with forward slashes or as an escaped string literal.
  for (const path of [...roots]) {
    roots.add(path.split(sep).join('/'));
    roots.add(JSON.stringify(path).slice(1, -1));
  }

  for (const path of roots) {
    const at = contents.indexOf(path);
    if (at !== -1) {
      const line = contents.slice(at, at + 200).split('\n')[0];
      throw new Error(`${bundlePath} holds the build path: ${line}`);
    }
  }
}

const CLAUDE_SDK = '@anthropic-ai/claude-agent-sdk';
const wizard = await bundle({
  entrypoints: [join(root, 'dist', 'main.js')],
  metafile: true,
  // The Wizard reads it as IS_HOG_ARCHIVE: no Claude Code, whoever calls `run`.
  define: { 'process.env.POSTHOG_WIZARD_HOG_ARCHIVE': '"1"' },
  outdir: layout,
  naming: ENTRY,
  external: [
    // The email preview renderer pulls in a browser bundle the Wizard never runs.
    '@react-email/render',
    // hog runs every program on pi, and the Anthropic harness needs a Claude
    // Code binary the archive does not ship. Without the SDK, a call into it
    // fails at once instead of looking for that binary.
    CLAUDE_SDK,
  ],
  plugins: [stubDevtools, readSiblingsFromBundle],
});
assertNoBuildPaths(join(layout, ENTRY));
const inlinedSdk = Object.keys(wizard.metafile.inputs).filter((input) =>
  input.includes(`node_modules/${CLAUDE_SDK}/`),
);
if (inlinedSdk.length > 0) {
  throw new Error(`${ENTRY} must leave ${CLAUDE_SDK} out: ${inlinedSdk[0]}`);
}

// The Wizard loads the adapter through jiti at run time, so it ships pre-bundled beside the bundle.
const adapter = findPackage('pi-mcp-adapter', root);
const adapterOut = join(layout, 'node_modules', 'pi-mcp-adapter');
await bundle({ entrypoints: [join(adapter, 'index.ts')], outdir: adapterOut });
assertNoBuildPaths(join(adapterOut, 'index.js'));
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

/** Copy `files` and the package.json of the package `name`, as `from` resolves it, into the layout. */
function vendor(name, from, files) {
  const source = findPackage(name, from);
  const target = join(layout, 'node_modules', name);
  for (const file of ['package.json', ...files]) {
    mkdirSync(dirname(join(target, file)), { recursive: true });
    cpSync(join(source, file), join(target, file));
  }
}

vendor('@virustotal/yara-x', warlock, ['pkg/yara_x_js_bg.wasm']);
vendor('quickjs-wasi', findPackage('@earendil-works/pi-codemode', root), [
  'quickjs.wasm',
]);

const files = {};
for (const path of readdirSync(layout, { recursive: true })) {
  const full = join(layout, path);
  if (statSync(full).isFile()) {
    files[path.split(sep).join('/')] = readFileSync(full);
  }
}
const archive = zipSync(files, { level: 9 });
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
    plugins: [readSiblingsFromBundle],
  });
  assertNoBuildPaths(join(out, 'smoke.js'));
}

console.log(
  `${ARCHIVE}: ${(archive.length / 1048576).toFixed(1)} MB, ${
    manifest.commands.length
  } commands, sha256 ${manifest.sha256}`,
);
// The bundle's analytics client keeps a timer alive once loaded.
process.exit(0);
