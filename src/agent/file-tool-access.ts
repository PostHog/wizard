import path from 'path';
import { logToFile } from '@utils/debug';
import { isEnvFileNameAnyCase, isTemplateEnvFileName } from '@utils/env-scan';
import { resolveRealPath } from '@utils/real-path';

type FileToolDenial = { behavior: 'deny'; message: string };

export type FileToolContext = {
  wizardAskPending?: boolean;
  workingDirectory?: string;
  fileRoot?: string;
};

const PATH_FIELD_BY_FILE_TOOL: Readonly<Record<string, string>> = {
  Read: 'file_path',
  Write: 'file_path',
  Edit: 'file_path',
  Grep: 'path',
  find: 'path',
  ls: 'path',
};

function isInsideRoot(realTarget: string, realRoot: string): boolean {
  const rootPrefix = realRoot.endsWith(path.sep)
    ? realRoot
    : realRoot + path.sep;
  return realTarget === realRoot || realTarget.startsWith(rootPrefix);
}

function isSecretEnvFileName(basename: string): boolean {
  return (
    isEnvFileNameAnyCase(basename) &&
    !isTemplateEnvFileName(basename.toLowerCase())
  );
}

function deny(message: string): FileToolDenial {
  logToFile(message);
  return { behavior: 'deny', message };
}

export function fileRootOf(context: FileToolContext): string | undefined {
  return context.fileRoot ?? context.workingDirectory;
}

function confinedRealPath(
  toolName: string,
  target: string,
  fileRoot: string | undefined,
): string | FileToolDenial {
  try {
    const realTarget = resolveRealPath(path.resolve(fileRoot ?? '.', target));
    if (
      !fileRoot ||
      isInsideRoot(realTarget, resolveRealPath(path.resolve(fileRoot)))
    ) {
      return realTarget;
    }
  } catch {
    return deny(
      `${toolName} of ${target} goes through too many symlinks to check. Work only with plain files inside the project directory.`,
    );
  }
  return deny(
    `${toolName} of ${target} is outside the project directory. Work only with files inside ${fileRoot}.`,
  );
}

export function fileToolDenial(
  toolName: string,
  input: Record<string, unknown>,
  context: FileToolContext,
): FileToolDenial | undefined {
  if (
    context.wizardAskPending &&
    (toolName === 'Write' || toolName === 'Edit')
  ) {
    return deny(
      `${toolName} is paused while a wizard_ask question is open. Wait for the user's answer to come back as a tool result before writing files.`,
    );
  }

  const pathField = PATH_FIELD_BY_FILE_TOOL[toolName];
  const target = pathField ? input[pathField] : undefined;
  if (typeof target !== 'string' || target === '') return undefined;

  const realTarget = confinedRealPath(toolName, target, fileRootOf(context));
  if (typeof realTarget !== 'string') return realTarget;

  const realName = path.basename(realTarget);
  if (realName !== path.basename(target) && isSecretEnvFileName(realName)) {
    return deny(
      `${toolName} of ${target} reaches the env file ${realName}. Use the wizard-tools MCP server (check_env_keys / set_env_values) to read or modify environment variables.`,
    );
  }
  return undefined;
}
