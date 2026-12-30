import type { ShellWord } from './shell-words';

export const NODE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const DIRECTORY_FLAGS = new Set(['--dir', '-C', '--prefix', '--cwd']);
const DIRECTORY_FLAG_ASSIGNMENT = /^--(?:dir|prefix|cwd)=/;

const NODE_LONG_OPTIONS = [
  'global',
  'local',
  'location',
  'package',
  'call',
  'prefix',
  'dir',
  'cwd',
];
const NODE_SHORT_OPTIONS: Record<string, string> = {
  g: 'global',
  C: 'prefix',
  p: 'package',
  c: 'call',
};
const NPM_SHORT_OPTIONS: Record<string, string> = {
  ...NODE_SHORT_OPTIONS,
  L: 'location',
};
const NODE_GLOBAL_OPTIONS = new Set(['global', 'local']);
const NODE_BOOLEAN_VALUE = /^(?:true|false)$/;
const NODE_DIRECTORY_OPTIONS = new Set(['prefix', 'dir', 'cwd']);
const NODE_EXEC_PROGRAM_OPTIONS = new Set(['package', 'call']);
const NODE_OPTION_WORD = /^(-+)((?:no-)*)([^=]*)(?:=(.*))?$/is;
const NODE_SHORT_CLUSTER = /^[a-zA-Z]+$/;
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

type NodeOption = {
  name: string;
  word: ShellWord;
  short: boolean;
  negations: number;
  attached?: string;
  valueWord?: ShellWord;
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

export function nodeSubcommandIndex(bin: string, parts: string[]): number {
  let i = 1;
  if (bin === 'yarn' && parts[i] === 'workspace' && parts[i + 1]) i += 2;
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
        (t === '-w' && bin === 'npm') ||
        (t !== undefined && DIRECTORY_FLAGS.has(t))) &&
      parts[i + 1]
    ) {
      i += 2;
    } else if (
      (t === '-w' && bin === 'pnpm') ||
      (t !== undefined && DIRECTORY_FLAG_ASSIGNMENT.test(t))
    ) {
      i++;
    } else {
      return i;
    }
  }
}

function nodeWords(bin: string, words: ShellWord[]): ShellWord[] {
  const separator = words.findIndex(
    (word, index) =>
      word.value === '--' && !/^-[^=]*$/.test(words[index - 1]?.value ?? ''),
  );
  const end = separator < 0 ? words.length : separator;
  const sub = nodeSubcommandIndex(
    bin,
    words.map((word) => word.value),
  );
  const toolOwnsRest = bin === 'pnpm' && words[sub]?.value === 'exec';
  return words.slice(1, toolOwnsRest ? Math.min(end, sub + 2) : end);
}

function longOptions(bare: string): string[] {
  if (bare === '') return [];
  return NODE_LONG_OPTIONS.filter((name) => name.startsWith(bare));
}

function shortLetters(dashes: string, noes: string, bare: string) {
  if (dashes.length === 1) return noes + bare;
  const cluster =
    NODE_SHORT_CLUSTER.test(bare) && (bare.length <= 2 || /[A-Z]/.test(bare));
  return cluster ? bare : '';
}

function nodeOptions(bin: string, words: ShellWord[]): NodeOption[] {
  const shortOptions = bin === 'npm' ? NPM_SHORT_OPTIONS : NODE_SHORT_OPTIONS;
  return words.flatMap((word, index) => {
    const match = NODE_OPTION_WORD.exec(word.value);
    if (!match) return [];
    const [, dashes, noes, bare, attached] = match;
    const next = attached === undefined ? words[index + 1] : undefined;
    const options: NodeOption[] = [];
    for (const name of longOptions(bare)) {
      options.push({
        name,
        word,
        short: false,
        negations: noes.length / 3,
        attached,
        valueWord: next,
      });
    }
    const letters = shortLetters(dashes, noes, bare);
    letters.split('').forEach((letter, at) => {
      const name = shortOptions[letter];
      if (!name) return;
      const isLastLetter = at === letters.length - 1;
      options.push({
        name,
        word,
        short: true,
        negations: 0,
        attached: isLastLetter ? attached : undefined,
        valueWord: isLastLetter ? next : undefined,
      });
    });
    return options;
  });
}

function turnsGlobalOff(option: NodeOption): boolean {
  if (option.short) return false;
  const isBareSpelling =
    option.attached === undefined &&
    !NODE_BOOLEAN_VALUE.test(option.valueWord?.value ?? '');
  const isGlobal = option.name === 'global';
  if (isBareSpelling) return option.negations % 2 === (isGlobal ? 1 : 0);
  return isGlobal && option.negations === 0 && option.attached === 'false';
}

function optionValue(option: NodeOption): string | undefined {
  return option.attached ?? option.valueWord?.value;
}

function directoryProblem(
  bin: string,
  option: NodeOption,
  isProjectDirectory: (directory: string) => boolean,
): string | undefined {
  const quoted = [option.word, option.valueWord].find(
    (word) => word && word.raw !== word.value,
  );
  if (quoted) {
    return `${quoted.raw} needs a plain relative path inside the project, with no quotes or escapes.`;
  }
  const value = optionValue(option);
  if (
    value !== undefined &&
    value === value.trim() &&
    isProjectDirectory(value)
  ) {
    return undefined;
  }
  return `A directory flag needs a relative path inside the project, such as ${bin} --dir <path>.`;
}

function nodeFlag(
  bin: string,
  words: ShellWord[],
  isProjectDirectory: (directory: string) => boolean,
): string | undefined {
  const ownWords = nodeWords(bin, words);
  const execs = bin === 'npm' && ownWords.some((word) => word.value === 'exec');
  for (const option of nodeOptions(bin, ownWords)) {
    const spelled = option.word.raw;
    if (
      (option.name === 'location' && optionValue(option) !== 'project') ||
      (NODE_GLOBAL_OPTIONS.has(option.name) && !turnsGlobalOff(option))
    ) {
      return `${spelled} installs outside the project and is not allowed.`;
    }
    if (execs && NODE_EXEC_PROGRAM_OPTIONS.has(option.name)) {
      return `npm exec ${spelled} runs a program other than the named tool and is not allowed.`;
    }
    const problem = NODE_DIRECTORY_OPTIONS.has(option.name)
      ? directoryProblem(bin, option, isProjectDirectory)
      : undefined;
    if (problem) return problem;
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
