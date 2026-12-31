import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { wizardCanUseTool } from '@agent/tool-policy';
import type { ToolGateContext } from './security';

type PolicyCall = { name: string; input: Record<string, unknown> };

const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

const asString = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const SHELL_DRIVE_PATH = /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i;

function windowsShellPath(filePath: string): string {
  if (filePath.startsWith('//') || filePath.includes('\\')) return filePath;
  const match = SHELL_DRIVE_PATH.exec(filePath);
  if (!match) return filePath;
  const suffix = (match[2] ?? '').replaceAll('/', '\\');
  return `${match[1].toUpperCase()}:\\${suffix}`;
}

function nativePath(filePath: string): string {
  if (process.platform !== 'win32') return filePath;
  const rewritten = windowsShellPath(filePath);
  return path.isAbsolute(rewritten) ? path.resolve(rewritten) : rewritten;
}

export function piToolPath(value: unknown): string {
  const spaced = asString(value).replace(UNICODE_SPACES, ' ');
  const unprefixed = nativePath(
    spaced.startsWith('@') ? spaced.slice(1) : spaced,
  );
  if (unprefixed === '~') return os.homedir();
  if (
    unprefixed.startsWith('~/') ||
    (process.platform === 'win32' && unprefixed.startsWith('~\\'))
  ) {
    return path.join(os.homedir(), unprefixed.slice(2));
  }
  if (!unprefixed.startsWith('file://')) return unprefixed;
  try {
    return fileURLToPath(unprefixed);
  } catch {
    return unprefixed;
  }
}

const withCurlyQuotes = (filePath: string): string =>
  filePath.replace(/'/g, '\u2019');

function piReadPath(filePath: string, fileRoot: string | undefined): string {
  if (!filePath || !fileRoot) return filePath;
  const resolved = path.resolve(fileRoot, filePath);
  const decomposed = resolved.normalize('NFD');
  const spellings = [
    resolved,
    resolved.replace(/ (AM|PM)\./gi, '\u202F$1.'),
    decomposed,
    withCurlyQuotes(resolved),
    withCurlyQuotes(decomposed),
  ];
  return spellings.find((spelling) => fs.existsSync(spelling)) ?? resolved;
}

function toClaudePolicyCall(
  toolName: string,
  input: Record<string, unknown>,
  fileRoot: string | undefined,
): PolicyCall {
  const toolPath = piToolPath(input.path);
  switch (toolName) {
    case 'bash':
      return { name: 'Bash', input: { command: asString(input.command) } };
    case 'read':
      return {
        name: 'Read',
        input: { file_path: piReadPath(toolPath, fileRoot) },
      };
    case 'write':
      return { name: 'Write', input: { file_path: toolPath } };
    case 'edit':
      return { name: 'Edit', input: { file_path: toolPath } };
    case 'grep':
      return { name: 'Grep', input: { path: toolPath, glob: input.glob } };
    case 'find':
    case 'ls':
      return { name: toolName, input: { path: toolPath } };
    default:
      return { name: toolName, input };
  }
}

export function policyDecision(
  toolName: string,
  input: Record<string, unknown>,
  ctx: ToolGateContext,
): ReturnType<typeof wizardCanUseTool> {
  const fileRoot = ctx.fileRoot ?? ctx.workingDirectory;
  const policy = toClaudePolicyCall(toolName, input, fileRoot);
  return wizardCanUseTool(policy.name, policy.input, {
    disallowedTools: ctx.disallowedTools,
    wizardAskPending: ctx.getWizardAskPending?.() ?? false,
    workingDirectory: ctx.workingDirectory,
    fileRoot,
    appHost: ctx.appHost,
    hogPath: ctx.hogPath,
  });
}

export function subagentGateContext(gate: ToolGateContext): ToolGateContext {
  return {
    ...gate,
    workingDirectory: undefined,
    fileRoot: gate.fileRoot ?? gate.workingDirectory,
  };
}
