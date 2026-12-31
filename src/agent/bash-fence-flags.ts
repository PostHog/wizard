import type { ShellWord } from './shell-words';

const GO_PROGRAM_FLAG = /^--?(?:toolexec|vettool)(?:=|$)/;
const PIP_LOCATION_FLAGS = [
  '--prefix',
  '--target',
  '--root',
  '--src',
  '--source',
  '--source-dir',
  '--source-directory',
];
const PIP_ENVIRONMENT_FLAGS = [
  '--user',
  '--system',
  '--break-system-packages',
  '--python',
];
const PIP_EXACT_OPTIONS_SHARING_A_PREFIX = new Set(['--pre']);
const UV_PYTHON_SHORT_FLAG = /^-[a-zA-Z]*p/;
const TOOL_VERSION_SPEC = /^(?!.*\.(?:tgz|tar|tar\.gz)$)[\w^~][\w.^~-]*$/i;

export const NODE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);

type NodeOption = {
  managers: ReadonlySet<string>;
  takesValue?: true;
  isDirectory?: true;
  isAllowedBeforeSubcommand?: true;
};

const ALL_MANAGERS = NODE_MANAGERS;
const NPM = new Set(['npm']);
const PNPM = new Set(['pnpm']);
const YARN = new Set(['yarn']);
const YARN_AND_PNPM = new Set(['yarn', 'pnpm']);
const YARN_AND_BUN = new Set(['yarn', 'bun']);
const NPM_AND_PNPM = new Set(['npm', 'pnpm']);
const BUN = new Set(['bun']);
const MANAGER_VERBS = new Set([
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
  'exec',
  'check',
]);
const YARN_PARSED_AFTER_SCRIPT = '--into';

const NODE_OPTIONS: Record<string, NodeOption> = {
  '--save': { managers: ALL_MANAGERS },
  '--save-dev': { managers: ALL_MANAGERS },
  '--save-exact': { managers: ALL_MANAGERS },
  '--save-prod': { managers: ALL_MANAGERS },
  '--save-optional': { managers: ALL_MANAGERS },
  '--save-peer': { managers: ALL_MANAGERS },
  '--no-save': { managers: ALL_MANAGERS },
  '--exact': { managers: ALL_MANAGERS },
  '--dev': { managers: ALL_MANAGERS },
  '--production': { managers: ALL_MANAGERS },
  '--prod': { managers: ALL_MANAGERS },
  '--force': { managers: ALL_MANAGERS },
  '--silent': { managers: ALL_MANAGERS },
  '--json': { managers: ALL_MANAGERS },
  '--frozen-lockfile': { managers: ALL_MANAGERS },
  '--no-frozen-lockfile': { managers: PNPM },
  '--prefer-offline': { managers: ALL_MANAGERS },
  '--offline': { managers: ALL_MANAGERS },
  '--ignore-scripts': { managers: ALL_MANAGERS },
  '--no-audit': { managers: NPM },
  '--no-fund': { managers: NPM },
  '--legacy-peer-deps': { managers: NPM },
  '--if-present': { managers: NPM_AND_PNPM },
  '--ignore-workspace-root-check': { managers: YARN_AND_PNPM },
  '--workspace-root': { managers: PNPM },
  '--recursive': { managers: PNPM, isAllowedBeforeSubcommand: true },
  '--latest': { managers: YARN_AND_PNPM },
  '--immutable': { managers: YARN },
  '--pure-lockfile': { managers: YARN },
  '--lockfile-only': { managers: PNPM },
  '--filter': {
    managers: PNPM,
    takesValue: true,
    isAllowedBeforeSubcommand: true,
  },
  '--workspace': {
    managers: NPM,
    takesValue: true,
    isAllowedBeforeSubcommand: true,
  },
  '--depth': { managers: NPM_AND_PNPM, takesValue: true },
  '--pattern': { managers: YARN, takesValue: true },
  '--dir': {
    managers: PNPM,
    takesValue: true,
    isDirectory: true,
    isAllowedBeforeSubcommand: true,
  },
  '--prefix': {
    managers: NPM,
    takesValue: true,
    isDirectory: true,
    isAllowedBeforeSubcommand: true,
  },
  '--cwd': {
    managers: YARN_AND_BUN,
    takesValue: true,
    isDirectory: true,
    isAllowedBeforeSubcommand: true,
  },
  '-C': {
    managers: PNPM,
    takesValue: true,
    isDirectory: true,
    isAllowedBeforeSubcommand: true,
  },
  '-w': { managers: NPM, takesValue: true, isAllowedBeforeSubcommand: true },
  '--all': { managers: NPM },
  '--no-package-lock': { managers: NPM },
  '--omit': { managers: NPM, takesValue: true },
  '--loglevel': { managers: NPM, takesValue: true },
  '--ignore-engines': { managers: YARN },
  '--verbose': { managers: ALL_MANAGERS },
  '-d': { managers: BUN },
  '-D': { managers: ALL_MANAGERS },
  '-E': { managers: ALL_MANAGERS },
  '-O': { managers: ALL_MANAGERS },
  '-P': { managers: ALL_MANAGERS },
  '-S': { managers: ALL_MANAGERS },
  '-r': { managers: PNPM, isAllowedBeforeSubcommand: true },
  '-L': { managers: PNPM },
  '-W': { managers: YARN },
};
const PNPM_WORKSPACE_ROOT = '-w';

type ReadOption = {
  word: ShellWord;
  option?: NodeOption;
  value?: string;
  valueWord?: ShellWord;
  width: number;
};

export function isPlainToolSpec(
  target: string,
  tools: ReadonlySet<string>,
): boolean {
  const versionAt = target.lastIndexOf('@');
  if (versionAt <= 0) return tools.has(target);
  return (
    tools.has(target.slice(0, versionAt)) &&
    TOOL_VERSION_SPEC.test(target.slice(versionAt + 1))
  );
}

function knownOption(bin: string, name: string): NodeOption | undefined {
  if (bin === 'pnpm' && name === PNPM_WORKSPACE_ROOT) {
    return { managers: PNPM, isAllowedBeforeSubcommand: true };
  }
  const option = Object.hasOwn(NODE_OPTIONS, name)
    ? NODE_OPTIONS[name]
    : undefined;
  return option?.managers.has(bin) ? option : undefined;
}

function readOption(
  bin: string,
  words: ShellWord[],
  index: number,
): ReadOption {
  const word = words[index];
  const assignAt = word.value.indexOf('=');
  const name = assignAt < 0 ? word.value : word.value.slice(0, assignAt);
  const option = knownOption(bin, name);
  if (assignAt >= 0) {
    const value = option?.takesValue
      ? word.value.slice(assignAt + 1)
      : undefined;
    return {
      word,
      option: value === undefined ? undefined : option,
      value,
      valueWord: word,
      width: 1,
    };
  }
  if (!option?.takesValue) return { word, option, width: 1 };
  const valueWord = words[index + 1];
  return { word, option, value: valueWord?.value, valueWord, width: 2 };
}

export function nodeSubcommandIndex(bin: string, parts: string[]): number {
  const words = parts.map((value) => ({ value, raw: value }));
  let i = 1;
  if (bin === 'yarn' && parts[i] === 'workspace' && parts[i + 1]) i += 2;
  while (parts[i]?.startsWith('-') && parts[i] !== '--') {
    const read = readOption(bin, words, i);
    if (!read.option?.isAllowedBeforeSubcommand) return i;
    i += read.width;
  }
  return i;
}

function nodeWords(bin: string, words: ShellWord[]): ShellWord[] {
  const separator = words.findIndex((word) => word.value === '--');
  const end = separator < 0 ? words.length : separator;
  const sub = nodeSubcommandIndex(
    bin,
    words.map((word) => word.value),
  );
  const toolStart = toolArgumentsStart(bin, words, sub, separator >= 0);
  return words.slice(0, Math.min(end, toolStart ?? end));
}

function scriptArgumentsStart(verb: string, sub: number): number | undefined {
  if (verb === 'run') return sub + 2;
  return MANAGER_VERBS.has(verb) ? undefined : sub + 1;
}

function toolArgumentsStart(
  bin: string,
  words: ShellWord[],
  sub: number,
  hasSeparator: boolean,
): number | undefined {
  const verb = words[sub]?.value;
  if (verb === undefined) return undefined;
  if (bin === 'pnpm') {
    return verb === 'exec' ? sub + 2 : scriptArgumentsStart(verb, sub);
  }
  const isWorkspaceCommand = words[1]?.value === 'workspace';
  if (bin !== 'yarn' || hasSeparator || isWorkspaceCommand) return undefined;
  const start = scriptArgumentsStart(verb, sub);
  if (start === undefined) return undefined;
  return words[start]?.value.startsWith(YARN_PARSED_AFTER_SCRIPT)
    ? undefined
    : start;
}

function valueProblem(
  bin: string,
  read: ReadOption,
  isProjectDirectory: (directory: string) => boolean,
): string | undefined {
  const { value, valueWord } = read;
  if (value === undefined || value === '' || value.startsWith('-')) {
    return `${read.word.raw} needs a value.`;
  }
  if (valueWord?.hasGlob) {
    return `${valueWord.raw} is a glob; name the value directly.`;
  }
  if (!read.option?.isDirectory) return undefined;
  const quoted = [read.word, valueWord].find(
    (word) => word && word.raw !== word.value,
  );
  if (quoted) {
    return `${quoted.raw} needs a plain relative path inside the project, with no quotes or escapes.`;
  }
  if (value === value.trim() && isProjectDirectory(value)) return undefined;
  return `A directory flag needs a relative path inside the project, such as ${bin} --dir <path>.`;
}

function nodeFlag(
  bin: string,
  words: ShellWord[],
  isProjectDirectory: (directory: string) => boolean,
): string | undefined {
  const ownWords = nodeWords(bin, words);
  const sub = nodeSubcommandIndex(
    bin,
    words.map((word) => word.value),
  );
  const globBeforeSubcommand = words
    .slice(0, sub + 1)
    .find((word) => word.hasGlob);
  if (globBeforeSubcommand) {
    return `${globBeforeSubcommand.raw} is a glob before the ${bin} subcommand; name it directly.`;
  }
  for (let i = 1; i < ownWords.length; ) {
    if (!ownWords[i].value.startsWith('-')) {
      i++;
      continue;
    }
    const read = readOption(bin, ownWords, i);
    if (!read.option) {
      return `${read.word.raw} is not an allowed ${bin} flag.`;
    }
    const problem = read.option.takesValue
      ? valueProblem(bin, read, isProjectDirectory)
      : undefined;
    if (problem) return problem;
    i += read.width;
  }
  return undefined;
}

function pipArguments(bin: string, parts: string[]): string[] | undefined {
  if (bin === 'pip' || bin === 'pip3') return parts.slice(1);
  const viaPython = bin.startsWith('python') && parts[1] === '-m';
  if (viaPython && parts[2] === 'pip') return parts.slice(3);
  if (bin === 'uv' && parts[1] === 'pip') return parts.slice(2);
  return undefined;
}

function spellsPipOption(arg: string, options: string[]): boolean {
  const name = arg.split('=')[0];
  if (!name.startsWith('--') || name.length < 4) return false;
  if (PIP_EXACT_OPTIONS_SHARING_A_PREFIX.has(name)) return false;
  return options.some((option) => option.startsWith(name));
}

function pipLocation(arg: string, next: string | undefined) {
  if (spellsPipOption(arg, PIP_LOCATION_FLAGS)) {
    return arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : next ?? '';
  }
  const shortCluster = /^-[a-zA-Z]*?t/.exec(arg);
  if (!shortCluster) return undefined;
  const attached = arg.slice(shortCluster[0].length).replace(/^=/, '');
  return attached === '' ? next ?? '' : attached;
}

function pipFlag(
  args: string[],
  isProjectDirectory: (directory: string) => boolean,
): string | undefined {
  const environmentFlag = args.find((arg) =>
    spellsPipOption(arg, PIP_ENVIRONMENT_FLAGS),
  );
  if (environmentFlag) {
    return `pip ${environmentFlag} installs outside the project and is not allowed.`;
  }
  const outside = args.find((arg, index) => {
    const location = pipLocation(arg, args[index + 1]);
    return location !== undefined && !isProjectDirectory(location);
  });
  return outside
    ? `pip ${outside} needs a relative path inside the project.`
    : undefined;
}

export function dangerousFlag(
  bin: string,
  words: ShellWord[],
  isProjectDirectory: (directory: string) => boolean,
): string | undefined {
  if (NODE_MANAGERS.has(bin)) return nodeFlag(bin, words, isProjectDirectory);
  const parts = words.map((word) => word.value);
  if (bin === 'go') {
    const goFlag = parts.find((arg) => GO_PROGRAM_FLAG.test(arg));
    return goFlag
      ? `${
          goFlag.split('=')[0]
        } runs an arbitrary program during the build and is not allowed.`
      : undefined;
  }
  const pipArgs = pipArguments(bin, parts);
  if (!pipArgs) return undefined;
  const uvPython =
    bin === 'uv'
      ? pipArgs.find((arg) => UV_PYTHON_SHORT_FLAG.test(arg))
      : undefined;
  if (uvPython) {
    return `uv pip ${uvPython} installs into another Python environment and is not allowed.`;
  }
  return pipFlag(pipArgs, isProjectDirectory);
}
