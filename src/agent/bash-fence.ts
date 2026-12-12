/**
 * Bash command fence: exact per-manager allowlists + shell-shape gates.
 *
 * In effect this gates the pi harness only — on the Anthropic arm `Bash` is
 * pre-allowed (BASE_ALLOWED_TOOLS), so canUseTool never sees it and the SDK's
 * OS sandbox + YARA hooks gate execution instead. pi has no OS sandbox yet,
 * so this string fence is its only execution gate.
 *
 * Threat model: the agent can already Write project files, so commands that
 * execute project-defined code (installs, builds) are equivalent risk by
 * construction. The fence must prevent: direct arbitrary shell, outward
 * registry actions (publish/push/deploy), arbitrary-package execution
 * (`npx <anything>` downloads and runs it), and shell injection. Matching is
 * token-exact per manager — keyword prefixes admitted `npm publish` via `pub`.
 * `rm` is allowed only as a plain delete of named files inside the project
 * root, and a package manager directory flag only with a folder inside it.
 */
import fs from 'fs';
import path from 'path';
import { LINTING_TOOLS } from './safe-tools';
import { isClaudeSettingsPath, isEnvFileNameAnyCase } from '@utils/env-scan';

export type BashFenceDecision =
  | { allowed: true }
  | { allowed: false; message: string; analyticsReason: string };

export type BashFenceOptions = {
  /** Project root. A plain `rm` of files inside it and package manager directory flags naming a folder inside it are allowed; absent, both are denied. */
  projectRoot?: string;
  /** The run's PostHog app. `hog auth login --host` may name only this host. */
  appHost?: string;
  /**
   * The absolute path of the hog installed on the machine, looked up when a
   * command runs it, since `install_hog` can install it mid-run. Only that
   * exact path runs hog: a bare `hog` resolves through a PATH the project can
   * shape.
   */
  hogPath?: () => string | null;
};

const NODE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const GRADLE_MANAGERS = new Set(['gradle', 'gradlew', './gradlew']);
const MAVEN_MANAGERS = new Set(['mvn', 'mvnw', './mvnw']);

const NODE_SUBCOMMANDS = [
  'install',
  'i',
  'ci',
  'add',
  'remove',
  'uninstall',
  'update',
  'view',
  'peers',
  'list',
  'ls',
];

// Build/verify script names: exact or `name:variant` (build:prod). No kebab
// continuations — `npm install-test` runs tests, `update-notifier` is not update.
const NODE_SCRIPT_NAMES = [
  'build',
  'lint',
  'format',
  'tsc',
  'typecheck',
  'type-check',
  'check-types',
  'check', // SvelteKit's canonical typecheck script (svelte-check)
  'types',
];

// npx executes the named registry package, so exact curated names only —
// `npx build` would run whoever owns the `build` package name.
const NPX_TOOLS = new Set([
  ...LINTING_TOOLS,
  'tsc',
  'expo',
  'pod-install',
  'cap',
]);

const PIP_SUBCOMMANDS = ['install', 'uninstall', 'show', 'list', 'index'];
/** `.venv/bin/pip`, `venv/bin/python3` — a venv-local interpreter, judged as the tool it is. */
const VENV_BIN = /^[\w./-]*\/bin\/(pip3?|python3?)$/;
/** `.venv/bin/ruff`, `venv/bin/mypy` — a tool installed into the venv. Only lint/format tools qualify. */
const VENV_TOOL = /^[\w./-]*\/bin\/([\w.-]+)$/;
const BUNDLE_SUBCOMMANDS = ['install', 'add', 'remove', 'update', 'show'];
const MAVEN_GOALS = [
  'install',
  'compile',
  'package',
  'verify',
  'dependency:tree',
];

/** Managers whose first subcommand is checked exactly against a fixed set. */
const SIMPLE_MANAGERS: Record<string, readonly string[]> = {
  pip: PIP_SUBCOMMANDS,
  pip3: PIP_SUBCOMMANDS,
  poetry: ['install', 'add', 'remove', 'show', 'lock', 'update'],
  pipenv: ['install', 'uninstall'],
  uv: ['add', 'remove', 'sync'], // `uv pip <sub>` handled separately
  pdm: ['install', 'add', 'remove'],
  conda: ['install', 'remove'],
  composer: ['install', 'require', 'update', 'remove', 'show'],
  bundle: BUNDLE_SUBCOMMANDS, // `bundle exec <lint tool>` handled separately
  bundler: BUNDLE_SUBCOMMANDS,
  gem: ['install', 'uninstall', 'list', 'search'],
  swift: ['package', 'build'],
  pod: ['install', 'update', 'search'],
  carthage: ['bootstrap', 'update'],
  // cargo build/check also execute code (build.rs build scripts + proc-macros),
  // accepted under the "builds are equivalent risk" model in the file header.
  // run/test are denied so the finished binary/tests aren't run; install/publish
  // are outward-facing.
  cargo: [
    'add',
    'remove',
    'build',
    'check',
    'fmt',
    'clippy',
    'metadata',
    'tree',
    'fetch',
  ],
  // mix runs arbitrary project-defined tasks, so only the dependency + build
  // tasks are listed. compile also executes code (compile-time macros), accepted
  // under the "builds are equivalent risk" model in the file header; run/test/
  // phx.server are denied so app code, tests, and servers aren't run.
  mix: [
    'deps.get',
    'deps.update',
    'deps.tree',
    'compile',
    'format',
    'hex.info',
  ],
  // Materializes the Xcode project from project.yml so xcodebuild can verify —
  // build-equivalent risk (runs on the project's own spec).
  xcodegen: ['generate'],
};

// go's verb list is closed: dependency + verify commands only. run/test/generate
// execute project-defined code; `go mod edit` can rewrite module requirements
// to arbitrary sources, so only the read/refresh mod subcommands are allowed.
const GO_SUBCOMMANDS = ['get', 'build', 'vet', 'fmt', 'version', 'list'];
const GO_MOD_SUBCOMMANDS = ['tidy', 'download', 'verify', 'graph', 'why'];
// `pub run` executes arbitrary packages, so it is excluded like npm exec.
const PUB_SUBCOMMANDS = ['add', 'remove', 'get', 'upgrade', 'outdated', 'deps'];
// flutter/dart verbs beyond `pub`. build (native build scripts) and analyze
// (analyzer plugins) can run project-defined code, same contract as
// `xcodebuild build`/`gradle assemble`. run/test/`pub run` are excluded only
// because they execute *arbitrary* code by design, like `xcodebuild test`.
const FLUTTER_DART_SUBCOMMANDS = ['analyze', 'build', 'clean', 'doctor'];

// Gradle tasks are verb-anchored camelCase: assembleDebug yes, publishToMavenCentral no.
const GRADLE_EXACT_TASKS = new Set(['build', 'clean', 'dependencies']);
const GRADLE_TASK_VERBS = ['assemble', 'compile', 'bundle', 'lint'];

// xcodebuild's action follows its flags, and flag values are bare tokens, so a
// positive action list is unparseable; only the test actions are out of contract.
const XCODEBUILD_DENIED_ACTIONS = new Set(['test', 'test-without-building']);

const DANGEROUS_OPERATORS = /[;`$()]/;

// Package manager flags that run a command in another directory.
const DIRECTORY_FLAGS = new Set(['--dir', '-C', '--prefix', '--cwd']);
const DIRECTORY_FLAG_ASSIGNMENT = /^--(?:dir|prefix|cwd)=/;
// Quotes, escapes, globs and home expansion would make the path bash passes differ from the one checked here.
const DIRECTORY_SHELL_CHARS = /[*?[\]~{}'"\\]/;

// Stricter than DANGEROUS_OPERATORS: a plain `rm` also refuses quotes,
// escapes, braces, redirects, and any whitespace but a space, so the targets
// checked here are exactly the words bash passes to rm.
const RM_SHELL_OPERATORS = /[;&|`$(){}<>'"\\]|[^\S ]/;

const ALLOWED_TOOLS_SUMMARY =
  'Allowed: npm/pnpm/yarn/bun (install|i|ci|add|remove|uninstall|update|view|list|ls, run <build/lint/typecheck script>), ' +
  'npx <lint tool|tsc|expo|pod-install|cap>, pip/pip3/poetry/pipenv/uv/pdm/conda (install/add/remove/...), ' +
  'python/python3 (-m venv <dir>, -m pip <install|...>, -m compileall <files>, -m <lint tool>, manage.py check), ' +
  'any <venv>/bin/pip|python plus <venv>/bin/<lint tool>, ' +
  'composer (install|require|update|remove|show), bundle (install|add|remove|update|show|exec <lint tool>), ' +
  'gem (install|uninstall|list|search), swift (package|build), pod (install|update|search), carthage (bootstrap|update), ' +
  'xcodegen (generate), xcodebuild (build/clean/archive actions), gradle/gradlew (build|clean|dependencies|assemble*/compile*/bundle*/lint* tasks), ' +
  'mvn (install|compile|package|verify|dependency:tree), ' +
  'flutter/dart (pub add/remove/get/upgrade/outdated/deps, analyze, build, clean, doctor), ' +
  'cargo (add|remove|build|check|fmt|clippy|metadata|tree|fetch), ' +
  'mix (deps.get|deps.update|deps.tree|compile|format|hex.info), ' +
  'go (get|build|vet|fmt|version|list, mod tidy/download/verify/graph/why).';

function deny(analyticsReason: string, message: string): BashFenceDecision {
  return { allowed: false, message, analyticsReason };
}

// hog, the PostHog command line, as error tracking's CI trust request runs it: a login, and the request.
// A preset as hog takes it: a bare name, or a name and a value such as `branch_push=main`, with no glob.
const HOG_PRESET = /^[a-z][a-z0-9_]*(=[\w./:@+-]+)?$/i;
const HOG_SHAPES =
  "Allowed hog shapes, with hog run by the path install_hog or the task's `hog` line gives: auth login [--region us|eu] [--host <this run's PostHog https URL>] [--wait] [-o json], and ci setup --scope error_tracking:write [--preset <name>=<value>]... [-o json].";

const withoutTrailingSlash = (url: string) => url.replace(/\/$/, '');

/** Whether `value` is this run's PostHog app, over https. */
function isRunHost(value: string | undefined, appHost: string | undefined) {
  if (!value || !appHost) return false;
  try {
    return (
      new URL(value).protocol === 'https:' &&
      withoutTrailingSlash(value) === withoutTrailingSlash(appHost)
    );
  } catch {
    return false;
  }
}

// Characters a shell reads literally. A path with any other, such as a glob's `[`, could expand to another file.
const LITERAL_PATH = /^[\w./@+-]+$/;

/** Whether `executable` is the machine's hog, by its exact absolute path. */
function isMachineHog(executable: string, options: BashFenceOptions) {
  if (!path.isAbsolute(executable) || path.basename(executable) !== 'hog') {
    return false;
  }
  if (!LITERAL_PATH.test(executable)) return false;
  return options.hogPath?.() === executable;
}

function hogDecision(
  parts: string[],
  command: string,
  options: BashFenceOptions,
): BashFenceDecision {
  const [, group, action, ...rest] = parts;
  const login = group === 'auth' && action === 'login';
  const ciSetup = group === 'ci' && action === 'setup';
  if (!login && !ciSetup) return denyCommand(command, HOG_SHAPES);

  for (let i = 0; i < rest.length; i++) {
    const [flag, value] = [rest[i], rest[i + 1]];
    if (login && flag === '--wait') continue;
    const valid =
      ((flag === '-o' || flag === '--output') && value === 'json') ||
      (login && flag === '--host' && isRunHost(value, options.appHost)) ||
      (login && flag === '--region' && (value === 'us' || value === 'eu')) ||
      (ciSetup && flag === '--scope' && value === 'error_tracking:write') ||
      (ciSetup && flag === '--preset' && HOG_PRESET.test(value ?? ''));
    if (!valid) return denyCommand(command, HOG_SHAPES);
    i++;
  }
  return { allowed: true };
}

function denyCommand(command: string, feedback: string): BashFenceDecision {
  const shown = command.length > 120 ? command.slice(0, 117) + '...' : command;
  return deny(
    'not in allowlist',
    `Bash command not allowed: \`${shown}\`. ${feedback}`,
  );
}

function isNodeScriptName(token: string): boolean {
  return NODE_SCRIPT_NAMES.some(
    (name) => token === name || token.startsWith(name + ':'),
  );
}

function isLintingTool(token: string): boolean {
  return LINTING_TOOLS.includes(token) || token === 'tsc';
}

/** The directories a package manager command names with a directory flag. Tool arguments after `exec` or `--` aren't its own. */
function directoryFlagValues(parts: string[]): string[] {
  const values: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    const t = parts[i];
    if (t === '--' || t === 'exec') break;
    if (DIRECTORY_FLAGS.has(t)) {
      values.push(parts[++i] ?? '');
    } else if (DIRECTORY_FLAG_ASSIGNMENT.test(t)) {
      values.push(t.slice(t.indexOf('=') + 1));
    }
  }
  return values;
}

/** A relative path to the project root or a folder inside it, with symlinks resolved. */
function isProjectDirectory(
  target: string,
  rawRoot: string | undefined,
): boolean {
  if (!rawRoot || !target || target.startsWith('-')) return false;
  if (path.isAbsolute(target) || DIRECTORY_SHELL_CHARS.test(target)) {
    return false;
  }
  if (target.split('/').includes('..')) return false;
  const root = realPathOf(path.resolve(rawRoot), path);
  const real = realPathOf(path.resolve(rawRoot, target), path);
  return real === root || real.startsWith(root + path.sep);
}

function nodeDecision(
  parts: string[],
  command: string,
  options: BashFenceOptions,
): BashFenceDecision {
  const bin = parts[0];
  if (
    !directoryFlagValues(parts).every((dir) =>
      isProjectDirectory(dir, options.projectRoot),
    )
  ) {
    return denyCommand(
      command,
      `A directory flag needs a relative path inside the project, such as ${bin} --dir <path>.`,
    );
  }
  let i = 1;
  if (bin === 'yarn' && parts[i] === 'workspace' && parts[i + 1]) i += 2;
  // Monorepo workspace-scoping flags may precede the subcommand.
  for (;;) {
    const t = parts[i];
    if (t === '-r' || t === '--recursive') {
      i++;
    } else if (
      t &&
      (t.startsWith('--filter=') || t.startsWith('--workspace='))
    ) {
      i++;
    } else if (
      (t === '--filter' ||
        t === '--workspace' ||
        (t === '-w' && bin === 'npm')) &&
      parts[i + 1]
    ) {
      i += 2;
    } else if (t === '-w' && bin === 'pnpm') {
      i++;
    } else if (t && DIRECTORY_FLAGS.has(t) && parts[i + 1]) {
      i += 2;
    } else if (t && DIRECTORY_FLAG_ASSIGNMENT.test(t)) {
      i++;
    } else {
      break;
    }
  }
  const sub = parts[i];
  const feedback = `Allowed ${bin} usage: ${bin} ${NODE_SUBCOMMANDS.join(
    '|',
  )} [args], ${bin} run <script named ${NODE_SCRIPT_NAMES.join(
    '/',
  )}>, ${bin} exec <lint tool>, or ${bin} <that script name or lint tool> directly.`;
  if (!sub) return denyCommand(command, feedback);
  if (sub === 'run') {
    const target = parts[i + 1];
    if (target && isNodeScriptName(target)) return { allowed: true };
    return denyCommand(command, feedback);
  }
  if (sub === 'exec') {
    const target = parts[i + 1];
    if (target && isLintingTool(target)) return { allowed: true };
    return denyCommand(command, feedback);
  }
  if (NODE_SUBCOMMANDS.includes(sub)) return { allowed: true };
  if (isNodeScriptName(sub) || isLintingTool(sub)) return { allowed: true };
  return denyCommand(command, feedback);
}

function npxDecision(parts: string[], command: string): BashFenceDecision {
  const target = parts[1];
  // No flags before the tool: -p/--package aliases an arbitrary package.
  if (!target || target.startsWith('-')) {
    return denyCommand(
      command,
      'npx may only run a known tool directly: tsc, expo, pod-install, cap, or a lint/format tool (eslint, prettier, biome, ...).',
    );
  }
  const name = target.replace(/@[^@/]*$/, ''); // eslint@8 -> eslint
  if (NPX_TOOLS.has(name)) return { allowed: true };
  return denyCommand(
    command,
    'npx may only run a known tool directly: tsc, expo, pod-install, cap, or a lint/format tool (eslint, prettier, biome, ...).',
  );
}

function gradleDecision(parts: string[], command: string): BashFenceDecision {
  let sawTask = false;
  for (const raw of parts.slice(1)) {
    if (raw.startsWith('-')) continue;
    const task = raw.replace(/^(?::[\w.-]+)+:/, ''); // :app:assembleDebug -> assembleDebug
    const ok =
      GRADLE_EXACT_TASKS.has(task) ||
      GRADLE_TASK_VERBS.some(
        (verb) =>
          task.startsWith(verb) && /^[A-Z]/.test(task.slice(verb.length)),
      );
    if (!ok) {
      return denyCommand(
        command,
        'Allowed gradle tasks: build, clean, dependencies, or assemble*/compile*/bundle*/lint* variants (flags OK).',
      );
    }
    sawTask = true;
  }
  return sawTask
    ? { allowed: true }
    : denyCommand(
        command,
        'Give gradle an allowed task: build, clean, dependencies, assembleDebug, ...',
      );
}

function mavenDecision(parts: string[], command: string): BashFenceDecision {
  let sawGoal = false;
  for (const raw of parts.slice(1)) {
    if (raw.startsWith('-')) continue;
    if (!MAVEN_GOALS.includes(raw)) {
      return denyCommand(
        command,
        `Allowed mvn goals: ${MAVEN_GOALS.join(', ')} (flags OK).`,
      );
    }
    sawGoal = true;
  }
  return sawGoal
    ? { allowed: true }
    : denyCommand(
        command,
        `Give mvn an allowed goal: ${MAVEN_GOALS.join(', ')}.`,
      );
}

function xcodebuildDecision(
  parts: string[],
  command: string,
): BashFenceDecision {
  for (const t of parts.slice(1)) {
    if (XCODEBUILD_DENIED_ACTIONS.has(t)) {
      return denyCommand(
        command,
        'xcodebuild test actions are not allowed; build, clean, and archive are.',
      );
    }
  }
  return { allowed: true };
}

/** Grammar decision for a single operator-free, pipe-free command. */
function commandDecision(
  command: string,
  options: BashFenceOptions,
): BashFenceDecision {
  const parts = command.split(/\s+/).filter(Boolean);
  const raw = parts[0];
  if (!raw) return denyCommand(command, ALLOWED_TOOLS_SUMMARY);
  // A venv-local interpreter (`.venv/bin/pip`, `venv/bin/python3`) is the
  // sanctioned way to install on Python — judge it as the tool it is.
  const bin = raw.match(VENV_BIN)?.[1] ?? raw;
  // A lint/format tool installed into the venv is reached by its venv path;
  // anything else under `<venv>/bin/` stays denied (it would be arbitrary exec).
  const venvTool = raw === bin ? raw.match(VENV_TOOL)?.[1] : undefined;
  if (venvTool && isLintingTool(venvTool)) return { allowed: true };
  if (NODE_MANAGERS.has(bin)) return nodeDecision(parts, command, options);
  if (bin === 'npx') return npxDecision(parts, command);
  if (GRADLE_MANAGERS.has(bin)) return gradleDecision(parts, command);
  if (MAVEN_MANAGERS.has(bin)) return mavenDecision(parts, command);
  if (bin === 'xcodebuild') return xcodebuildDecision(parts, command);
  if (isMachineHog(raw, options)) return hogDecision(parts, command, options);
  if (bin === 'rm') {
    return denyCommand(
      command,
      options.projectRoot
        ? 'rm may only delete named files inside the project, as a plain rm [-f] <file...> with nothing else on the line: no recursion, globs, quotes, `..`, redirects, pipes, or .env files.'
        : 'rm is not available in this session.',
    );
  }
  if (bin === 'python' || bin === 'python3') {
    // Django's system check.
    if (parts[1] === 'manage.py' && parts[2] === 'check') {
      return { allowed: true };
    }
    // Creating the venv the runtime notes ask for, and installing through it.
    // `python -c` stays denied — that is arbitrary code.
    if (parts[1] === '-m' && parts[2] === 'venv' && parts[3]) {
      return { allowed: true };
    }
    if (
      parts[1] === '-m' &&
      parts[2] === 'pip' &&
      parts[3] &&
      PIP_SUBCOMMANDS.includes(parts[3])
    ) {
      return { allowed: true };
    }
    // `-m compileall` is Python's typecheck-equivalent — the verify step has no
    // other way to prove the edited files parse. It byte-compiles without
    // importing them, so it never runs project code.
    if (parts[1] === '-m' && parts[2] === 'compileall') {
      return { allowed: true };
    }
    // `python -m <lint tool>` — how ruff/black/mypy are invoked inside a venv.
    if (parts[1] === '-m' && parts[2] && isLintingTool(parts[2])) {
      return { allowed: true };
    }
    return denyCommand(
      command,
      `Allowed ${bin} shapes: -m venv <dir>, -m pip <${PIP_SUBCOMMANDS.join(
        '|',
      )}>, -m compileall <files>, -m <lint tool>, manage.py check.`,
    );
  }
  if (bin === 'flutter' || bin === 'dart') {
    if (parts[1] === 'pub') {
      if (parts[2] && PUB_SUBCOMMANDS.includes(parts[2]))
        return { allowed: true };
      return denyCommand(
        command,
        `Allowed ${bin} pub subcommands: ${PUB_SUBCOMMANDS.join(', ')}.`,
      );
    }
    if (parts[1] && FLUTTER_DART_SUBCOMMANDS.includes(parts[1]))
      return { allowed: true };
    return denyCommand(
      command,
      `Allowed ${bin} usage: ${bin} pub <${PUB_SUBCOMMANDS.join(
        '|',
      )}>, or ${bin} <${FLUTTER_DART_SUBCOMMANDS.join(
        '|',
      )}>. run/test execute arbitrary code and are not allowed.`,
    );
  }
  if (bin === 'go') {
    if (parts[1] === 'mod') {
      if (parts[2] && GO_MOD_SUBCOMMANDS.includes(parts[2]))
        return { allowed: true };
      return denyCommand(
        command,
        `Allowed go mod subcommands: ${GO_MOD_SUBCOMMANDS.join(', ')}.`,
      );
    }
    if (parts[1] && GO_SUBCOMMANDS.includes(parts[1])) {
      // -toolexec runs an arbitrary program on every build/vet action, so the
      // allowed verbs above are not safe with it. Deny it explicitly.
      const toolexec = parts
        .slice(2)
        .find((p) => p === '-toolexec' || p.startsWith('-toolexec='));
      if (toolexec)
        return denyCommand(
          command,
          'The -toolexec flag runs an arbitrary program during the build and is not allowed.',
        );
      return { allowed: true };
    }
    return denyCommand(
      command,
      `Allowed go subcommands: ${GO_SUBCOMMANDS.join(
        ', ',
      )}, mod <${GO_MOD_SUBCOMMANDS.join(
        '|',
      )}>. go run/test/generate execute project code and are not allowed.`,
    );
  }
  if (bin === 'uv' && parts[1] === 'pip') {
    if (parts[2] && PIP_SUBCOMMANDS.includes(parts[2]))
      return { allowed: true };
    return denyCommand(
      command,
      `Allowed uv pip subcommands: ${PIP_SUBCOMMANDS.join(', ')}.`,
    );
  }
  if ((bin === 'bundle' || bin === 'bundler') && parts[1] === 'exec') {
    if (parts[2] && isLintingTool(parts[2])) return { allowed: true };
    return denyCommand(
      command,
      `bundle exec may only run a lint/format tool (rubocop, ...). Allowed bundle subcommands: ${BUNDLE_SUBCOMMANDS.join(
        ', ',
      )}, exec <lint tool>.`,
    );
  }
  const subs = SIMPLE_MANAGERS[bin];
  if (subs) {
    if (parts[1] && subs.includes(parts[1])) return { allowed: true };
    const exec =
      bin === 'bundle' || bin === 'bundler' ? ', exec <lint tool>' : '';
    return denyCommand(
      command,
      `Allowed ${bin} subcommands: ${subs.join(', ')}${exec}.`,
    );
  }
  return denyCommand(
    command,
    `\`${bin}\` is not an allowed tool. ${ALLOWED_TOOLS_SUMMARY}`,
  );
}

/** True when a target names a non-env file strictly inside the project root, with no flag, glob, or `..`. */
function isDeletableProjectFile(
  target: string,
  root: string,
  p: typeof path,
): boolean {
  if (target.startsWith('-')) return false; // a flag, not a file
  if (/[*?[\]~]/.test(target)) return false; // glob / home expansion
  if (target.split('/').includes('..')) return false; // bash follows a symlink before `..`
  if (isEnvFileNameAnyCase(p.basename(target))) return false; // secrets
  if (isClaudeSettingsPath(target, root)) return false; // secrets

  // Compare real paths, so a symlinked directory on the way can't lead out.
  const resolved = p.resolve(root, target);
  const realTarget = p.join(
    realPathOf(p.dirname(resolved), p),
    p.basename(resolved),
  );
  return realTarget.startsWith(realPathOf(root, p) + p.sep);
}

/** `target` with its deepest existing ancestor's symlinks resolved; a missing tail stays as written. */
function realPathOf(target: string, p: typeof path): string {
  const missing: string[] = [];
  for (let dir = target; ; dir = p.dirname(dir)) {
    try {
      return p.join(fs.realpathSync.native(dir), ...missing);
    } catch {
      if (p.dirname(dir) === dir) return target;
      missing.unshift(p.basename(dir));
    }
  }
}

/**
 * A plain `rm [-f] <file...>` whose every target is a file inside the project
 * root. Path checks run through the host's `path` (win32 on Windows, posix
 * elsewhere); pi always executes commands via a POSIX bash, so targets use
 * forward slashes.
 */
export function isScopedFileRemoval(
  command: string,
  rawRoot: string | undefined,
  p: typeof path = path,
): boolean {
  if (!rawRoot) return false; // no root to contain against
  const root = p.resolve(rawRoot);
  const trimmed = command.trim();
  if (RM_SHELL_OPERATORS.test(trimmed)) return false;

  const [executable, ...args] = trimmed.split(/ +/);
  if (executable !== 'rm') return false;

  if (args[0] === '-f') args.shift();
  if (args.length === 0) return false;

  return args.every((arg) => isDeletableProjectFile(arg, root, p));
}

function tailArgsAreSafe(argStr: string): boolean {
  const args = argStr.trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^-[nc]$/.test(a)) {
      if (!/^[+-]?\d+$/.test(args[i + 1] ?? '')) return false;
      i++;
    } else if (!/^-[nc]?\+?\d+$/.test(a)) {
      return false;
    }
  }
  return true;
}

/**
 * Full fence decision for a Bash command: a plain project-scoped `rm` first,
 * then shell-shape gates (separators, redirects, pipes), then the per-manager
 * grammar.
 */
export function evaluateBashCommand(
  rawCommand: string,
  options: BashFenceOptions = {},
): BashFenceDecision {
  const command = rawCommand.trim();
  // Before the redirect cleanup below, which would strip `>/dev/null` off an rm.
  if (isScopedFileRemoval(command, options.projectRoot)) {
    return { allowed: true };
  }
  // Newlines separate commands in bash; token splitting would flatten
  // `npm install x\ncurl evil` into one "allowed" command.
  if (/[\r\n]/.test(command)) {
    return deny(
      'dangerous operators',
      'Bash command not allowed. Multi-line commands are not permitted — run one command at a time.',
    );
  }
  if (DANGEROUS_OPERATORS.test(command)) {
    return deny(
      'dangerous operators',
      'Bash command not allowed. Shell operators like ; ` $ ( ) are not permitted.',
    );
  }
  // Strip harmless output-silencing redirects, then ban the rest: `>` writes
  // command output to any path, `<`/here-docs feed arbitrary files in.
  const normalized = command
    .replace(/\s*\d*>&\d+\s*/g, ' ')
    .replace(/\s*\d*>\s*\/dev\/null\s*/g, ' ')
    .trim();
  if (/[<>]/.test(normalized)) {
    return deny(
      'disallowed redirect',
      'Bash command not allowed. Redirects are not permitted (only 2>&1 and >/dev/null).',
    );
  }
  const pipeMatch = normalized.match(
    /^(.+?)\s*\|\s*(?:tail|head)((?:\s+\S+)*)\s*$/,
  );
  if (pipeMatch) {
    const base = pipeMatch[1].trim();
    if (/[|&]/.test(base)) {
      return deny(
        'multiple pipes',
        'Bash command not allowed. Only a single pipe to tail/head is permitted.',
      );
    }
    if (!tailArgsAreSafe(pipeMatch[2])) {
      return deny(
        'disallowed pipe',
        'Bash command not allowed. tail/head may only take numeric flags (-n 50, -c 200) — no file arguments.',
      );
    }
    return commandDecision(base, options);
  }
  if (/[|&]/.test(normalized)) {
    return deny(
      'disallowed pipe',
      'Bash command not allowed. Pipes are only permitted as a single | tail/head for output limiting.',
    );
  }
  return commandDecision(normalized, options);
}
