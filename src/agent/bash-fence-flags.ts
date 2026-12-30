import type { ShellWord } from './shell-words';

export const NODE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
export const DIRECTORY_FLAGS = new Set(['--dir', '-C', '--prefix', '--cwd']);
export const DIRECTORY_FLAG_ASSIGNMENT = /^--(?:dir|prefix|cwd)=/;

const GLOBAL_FLAG = /^--global(?:=(?!false$).*)?$/;
const SHORT_FLAG_CLUSTER_WITH_GLOBAL = /^-[a-zA-Z]*g[a-zA-Z]*$/;
const NPM_EXEC_OTHER_PROGRAM_FLAG = /^(?:-p|--package|-c|--call)(?:=|$)/;
const GO_PROGRAM_FLAG = /^--?(?:toolexec|vettool)(?:=|$)/;
const PIP_LOCATION_FLAGS = ['--prefix', '--target', '--root', '--src'];
const PIP_ENVIRONMENT_FLAGS = [
  '--user',
  '--system',
  '--break-system-packages',
  '--python',
];
const PIP_EXACT_OPTIONS_SHARING_A_PREFIX = new Set(['--pre']);
const TOOL_VERSION_SPEC = /^[\w^~][\w.^~-]*$/;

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

/** The directories a package manager command names with a directory flag. Tool arguments after `exec` or `--` aren't its own. */
export function directoryFlagValues(parts: string[]): string[] {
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

function wordsBeforeSeparator(words: ShellWord[]): ShellWord[] {
  const separator = words.findIndex((word) => word.value === '--');
  return separator < 0 ? words.slice(1) : words.slice(1, separator);
}

function quotedDirectory(leadingWords: ShellWord[]): string | undefined {
  const execAt = leadingWords.findIndex((word) => word.value === 'exec');
  const words = execAt < 0 ? leadingWords : leadingWords.slice(0, execAt);
  const quoted = words.find((word, index) => {
    const flagValue = DIRECTORY_FLAGS.has(words[index - 1]?.value ?? '');
    const isDirectoryWord =
      flagValue ||
      DIRECTORY_FLAGS.has(word.value) ||
      DIRECTORY_FLAG_ASSIGNMENT.test(word.value);
    return isDirectoryWord && word.raw !== word.value;
  });
  return quoted
    ? `${quoted.raw} needs a plain relative path inside the project, with no quotes or escapes.`
    : undefined;
}

function isGlobalFlag(arg: string, next: string | undefined): boolean {
  return (
    GLOBAL_FLAG.test(arg) ||
    SHORT_FLAG_CLUSTER_WITH_GLOBAL.test(arg) ||
    arg === '--location=global' ||
    (arg === '--location' && next === 'global')
  );
}

function nodeFlag(bin: string, args: string[]): string | undefined {
  const globalFlag = args.find((arg, index) =>
    isGlobalFlag(arg, args[index + 1]),
  );
  if (globalFlag) {
    return `${globalFlag} installs outside the project and is not allowed.`;
  }
  if (bin !== 'npm' || !args.includes('exec')) return undefined;
  const execFlag = args.find((arg) => NPM_EXEC_OTHER_PROGRAM_FLAG.test(arg));
  return execFlag
    ? `npm exec ${execFlag} runs a program other than the named tool and is not allowed.`
    : undefined;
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
  const attached = arg.slice(shortCluster[0].length);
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
  const leadingWords = wordsBeforeSeparator(words);
  const args = leadingWords.map((word) => word.value);
  const parts = words.map((word) => word.value);
  if (NODE_MANAGERS.has(bin)) {
    return quotedDirectory(leadingWords) ?? nodeFlag(bin, args);
  }
  if (bin === 'go') {
    const goFlag = parts.find((arg) => GO_PROGRAM_FLAG.test(arg));
    return goFlag
      ? `${
          goFlag.split('=')[0]
        } runs an arbitrary program during the build and is not allowed.`
      : undefined;
  }
  const pipArgs = pipArguments(bin, parts);
  return pipArgs ? pipFlag(pipArgs, isProjectDirectory) : undefined;
}
