// A program's PostHog MCP tool allowlist, enforced on each harness's tool call.

import type { HookCallbackMatcher } from './yara-hooks';
import { logToFile } from '@utils/debug';

/** The tool that gives a pi subagent its program's `subagentPosthogTools`. Here, so the security gate can name it without loading the pi SDK. */
export const SUBAGENT_POSTHOG_TOOL = 'call_posthog_tool';

// Read-only discovery commands of the `exec` tool.
const DISCOVERY_VERBS: ReadonlySet<string> = new Set([
  'help',
  'tools',
  'search',
  'info',
  'schema',
]);

/** The refusal for a PostHog MCP tool outside the program's allowlist. */
export function posthogToolNotAllowed(tool: string): string {
  return `PostHog tool ${tool} is not allowed for this program. Use only the PostHog tools the task needs.`;
}

/** Why an `exec` call is refused: only discovery and `call` of a listed tool pass. */
export function posthogExecBlockReason(
  input: Record<string, unknown>,
  allowed: readonly string[],
): string | undefined {
  const command = typeof input.command === 'string' ? input.command.trim() : '';
  const [verb = '', ...rest] = command.split(/\s+/);
  // `call` takes flags such as `--json` and `--confirm` before the tool name.
  const tool = rest.find((word) => !word.startsWith('--')) ?? '';
  if (DISCOVERY_VERBS.has(verb)) return undefined;
  if (verb === 'call' && tool) {
    return allowed.includes(tool) ? undefined : posthogToolNotAllowed(tool);
  }
  return 'This PostHog command is not allowed for this program. Use `tools`, `search`, `info`, `schema` or `call <tool> <json>`.';
}

/** The proxy tool takes its arguments as an object or as a JSON string, where an escape can hide a name. */
function decodeArgs(args: unknown): unknown {
  if (typeof args !== 'string') return args;
  try {
    return JSON.parse(args);
  } catch {
    return args; // the proxy refuses it too
  }
}

/**
 * Why a call is refused because it names a denied tool. Without an allowlist
 * every other command passes, so the name counts anywhere in the call.
 */
export function posthogDeniedToolReason(
  toolName: string,
  input: Record<string, unknown>,
  denied: readonly string[],
): string | undefined {
  // Only `exec` runs `command`. On another tool the field is free text.
  if (/(^|_)exec$/.test(toolName) && typeof input.command === 'string') {
    const [verb] = input.command.trim().split(/\s+/);
    if (DISCOVERY_VERBS.has(verb)) return undefined;
  }
  const decoded = { ...input, args: decodeArgs(input.args) };
  const call = `${toolName} ${JSON.stringify(decoded)}`;
  const tool = denied.find((name) => call.includes(name));
  return tool && posthogToolNotAllowed(tool);
}

/** SDK PreToolUse hook; it fires for every call, subagents included, in any permission mode. */
export function createPostHogToolHook(
  policy: { allowed?: readonly string[]; denied?: readonly string[] },
  serverName: string,
): HookCallbackMatcher {
  const { allowed, denied = [] } = policy;
  const prefix = `mcp__${serverName}__`;
  const blockReason = (input: Record<string, unknown>): string | undefined => {
    const toolName = typeof input.tool_name === 'string' ? input.tool_name : '';
    if (!toolName.startsWith(prefix)) return undefined;
    const tool = toolName.slice(prefix.length);
    const toolInput =
      input.tool_input && typeof input.tool_input === 'object'
        ? (input.tool_input as Record<string, unknown>)
        : {};
    const deniedReason = posthogDeniedToolReason(tool, toolInput, denied);
    if (deniedReason || !allowed) return deniedReason;
    if (tool !== 'exec')
      return allowed.includes(tool) ? undefined : posthogToolNotAllowed(tool);
    return posthogExecBlockReason(toolInput, allowed);
  };
  return {
    hooks: [
      (input) => {
        const reason = blockReason(input);
        if (!reason) return Promise.resolve({});
        logToFile(
          `[posthog-tools] BLOCK ${String(input.tool_name)}: ${reason}`,
        );
        return Promise.resolve({ decision: 'block', reason });
      },
    ],
  };
}
