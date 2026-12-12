import path from 'path';
import { logToFile } from '@utils/debug';
import { analytics } from '@utils/analytics';
import {
  globCanSelectClaudeSettings,
  globCanSelectEnvFile,
  isClaudeDirPath,
  isClaudeSettingsPath,
  isEnvFileNameAnyCase,
  isTemplateEnvFileName,
} from '@utils/env-scan';
import { evaluateBashCommand } from './bash-fence';

export const READ_ONLY_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep'];

/**
 * Permission hook that allows only safe commands. Bash commands are gated by
 * the exact per-manager fence in bash-fence.ts (install/build/typecheck/lint
 * commands, single | tail/head, 2>&1).
 *
 * `wizardAskPending` is true while a wizard_ask overlay is open — when set,
 * Write/Edit calls are denied as a defense-in-depth measure against a
 * misbehaving agent that races to mutate files before the question is
 * answered. The SDK's tool-result protocol already pauses the agent here;
 * this guard is a belt-and-suspenders second line.
 */
export function wizardCanUseTool(
  toolName: string,
  input: Record<string, unknown>,
  context: {
    readOnly?: boolean;
    wizardAskPending?: boolean;
    disallowedTools?: readonly string[];
    /** A debug run's line for each Bash decision. */
    onDebug?: (line: string) => void;
    /** Project root; the bash fence allows a plain `rm` of files inside it. */
    workingDirectory?: string;
    /** The run's PostHog app, the only host `hog auth login --host` may name. */
    appHost?: string;
    /** The machine hog's absolute path, the only way Bash may run hog. */
    hogPath?: () => string | null;
  } = {},
):
  | { behavior: 'allow'; updatedInput: Record<string, unknown> }
  | { behavior: 'deny'; message: string } {
  if (context.readOnly && !READ_ONLY_TOOLS.includes(toolName)) {
    return {
      behavior: 'deny',
      message: `Tool ${toolName} is disabled for read-only runs.`,
    };
  }

  // Hard gate on the program's disallow list. The SDK's own disallowedTools
  // option blocks tools at the parent level, but does NOT reliably propagate
  // to dispatched subagents (their AgentDefinition has its own field which the
  // SDK appears to ignore for MCP tools). canUseTool is invoked for every
  // tool call regardless of which agent layer emitted it, so denying here is
  // the only certain block.
  if (context.disallowedTools?.includes(toolName)) {
    logToFile(`Denying disallowed tool: ${toolName}`);
    return {
      behavior: 'deny',
      message: `Tool ${toolName} is disabled for this program.`,
    };
  }

  if (
    context.wizardAskPending &&
    (toolName === 'Write' || toolName === 'Edit')
  ) {
    logToFile(`Denying ${toolName} while wizard_ask overlay is open`);
    return {
      behavior: 'deny',
      message: `${toolName} is paused while a wizard_ask question is open. Wait for the user's answer to come back as a tool result before writing files.`,
    };
  }

  // Block direct reads/writes of real .env files — use wizard-tools MCP instead.
  // Example/template files (.env.example, .env.sample, .env.template, .env.dist)
  // carry no secrets and are meant to be committed, so they stay writable.
  if (toolName === 'Read' || toolName === 'Write' || toolName === 'Edit') {
    const filePath = typeof input.file_path === 'string' ? input.file_path : '';
    const basename = path.basename(filePath);
    if (
      isEnvFileNameAnyCase(basename) &&
      !isTemplateEnvFileName(basename.toLowerCase())
    ) {
      logToFile(`Denying ${toolName} on env file: ${filePath}`);
      return {
        behavior: 'deny',
        message: `Direct ${toolName} of ${basename} is not allowed. Use the wizard-tools MCP server (check_env_keys / set_env_values) to read or modify environment variables.`,
      };
    }
    if (isClaudeSettingsPath(filePath, context.workingDirectory)) {
      logToFile(`Denying ${toolName} on Claude settings file: ${filePath}`);
      return {
        behavior: 'deny',
        message: `Direct ${toolName} of Claude settings files (${basename}) is not allowed.`,
      };
    }
    return { behavior: 'allow', updatedInput: input };
  }

  // Block Grep when it targets a .env or Claude settings file, by path or by
  // a glob that selects one; ripgrep lets a glob override .gitignore.
  if (toolName === 'Grep') {
    const grepPath = typeof input.path === 'string' ? input.path : '';
    const glob = typeof input.glob === 'string' ? input.glob : '';
    const searchRoot = grepPath
      ? path.resolve(context.workingDirectory ?? '.', grepPath)
      : context.workingDirectory;
    if (glob && globCanSelectEnvFile(glob, searchRoot)) {
      logToFile(`Denying Grep glob that selects env files: ${glob}`);
      return {
        behavior: 'deny',
        message: `Grep with glob ${glob} can search .env files and is not allowed. Narrow the glob, or use the wizard-tools MCP server (check_env_keys) to check environment variables.`,
      };
    }
    if (glob && globCanSelectClaudeSettings(glob)) {
      logToFile(`Denying Grep glob that selects Claude settings: ${glob}`);
      return {
        behavior: 'deny',
        message: `Grep with glob ${glob} can search Claude settings files and is not allowed. Narrow the glob to exclude .claude/settings*.`,
      };
    }
    if (grepPath && isEnvFileNameAnyCase(path.basename(grepPath))) {
      logToFile(`Denying Grep on env file: ${grepPath}`);
      return {
        behavior: 'deny',
        message: `Grep on ${path.basename(
          grepPath,
        )} is not allowed. Use the wizard-tools MCP server (check_env_keys) to check environment variables.`,
      };
    }
    if (
      grepPath &&
      (isClaudeSettingsPath(grepPath, context.workingDirectory) ||
        isClaudeDirPath(grepPath, context.workingDirectory))
    ) {
      logToFile(`Denying Grep on Claude settings path: ${grepPath}`);
      return {
        behavior: 'deny',
        message: `Grep on ${path.basename(
          grepPath,
        )} is not allowed because it targets Claude settings files.`,
      };
    }
    return { behavior: 'allow', updatedInput: input };
  }

  // Allow all other non-Bash tools
  if (toolName !== 'Bash') {
    return { behavior: 'allow', updatedInput: input };
  }

  const command = (
    typeof input.command === 'string' ? input.command : ''
  ).trim();

  const decision = evaluateBashCommand(command, {
    projectRoot: context.workingDirectory,
    appHost: context.appHost,
    hogPath: context.hogPath,
  });
  if (decision.allowed) {
    logToFile(`Allowing bash command: ${command}`);
    context.onDebug?.(`Allowing bash command: ${command}`);
    return { behavior: 'allow', updatedInput: input };
  }

  logToFile(`Denying bash command (${decision.analyticsReason}): ${command}`);
  context.onDebug?.(
    `Denying bash command (${decision.analyticsReason}): ${command}`,
  );
  analytics.wizardCapture('bash denied', {
    reason: decision.analyticsReason,
    command,
  });
  return { behavior: 'deny', message: decision.message };
}
