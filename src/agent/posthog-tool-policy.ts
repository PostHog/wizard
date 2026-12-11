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

export type PostHogToolDenyRule = {
  deniedPrefixes: readonly string[];
  allowed: readonly string[];
};

const MAX_DECODE_DEPTH = 8;

function normalizePostHogToolName(name: string): string {
  return name
    .toLowerCase()
    .replace(/_/g, '-')
    .replace(/^posthog-/, '');
}

function withUnicodeEscapesDecoded(text: string): string {
  const decoded = text.replace(/\\+u([0-9a-fA-F]{4})/g, (_escape, hex) =>
    String.fromCharCode(parseInt(hex as string, 16)),
  );
  return decoded === text ? text : withUnicodeEscapesDecoded(decoded);
}

/** Parses a call body the way the exec server does: trimmed, trailing `--json`/`--confirm` dropped, a stringified object unwrapped. */
function parsedJsonIn(text: string): unknown {
  const body = text.trim().replace(/(\s+--(json|confirm))+$/, '');
  const starts = ['{', '[', '"']
    .map((opener) => body.indexOf(opener))
    .filter((index) => index !== -1);
  for (const start of starts) {
    try {
      return JSON.parse(body.slice(start)) as unknown;
    } catch {
      continue;
    }
  }
  return undefined;
}

const UNREADABLE_BODY = '(unreadable arguments)';

function callTargetAndBody(
  command: string,
): { target: string; body: string } | undefined {
  const [verb = '', ...rest] = command.trim().split(/\s+/);
  if (verb.toLowerCase() !== 'call') return undefined;
  const targetIndex = rest.findIndex((word) => !word.startsWith('--'));
  if (targetIndex === -1) return undefined;
  const body = rest
    .slice(targetIndex + 1)
    .filter((word) => word !== '--json' && word !== '--confirm')
    .join(' ');
  return { target: rest[targetIndex], body };
}

const DISPATCH_ARGUMENT_FIELDS: ReadonlySet<string> = new Set([
  'args',
  'arguments',
]);

function namesInPayload(text: string, decodes: number): string[] {
  if (decodes > MAX_DECODE_DEPTH) return [UNREADABLE_BODY];
  const parsed =
    parsedJsonIn(text) ?? parsedJsonIn(withUnicodeEscapesDecoded(text));
  if (parsed === undefined) return text.trim() === '' ? [] : [UNREADABLE_BODY];
  if (typeof parsed === 'string') return namesInPayload(parsed, decodes + 1);
  return dispatchedToolNames(parsed, decodes + 1);
}

function namesInCommand(command: string, decodes: number): string[] {
  const call = callTargetAndBody(withUnicodeEscapesDecoded(command));
  if (!call) return [];
  if (call.body === '') return [call.target];
  return [call.target, ...namesInPayload(command, decodes)];
}

function namesInField(
  field: string,
  value: unknown,
  decodes: number,
): string[] {
  if (typeof value !== 'string') return dispatchedToolNames(value, decodes);
  if (field === 'tool') return [withUnicodeEscapesDecoded(value).trim()];
  if (field === 'command') return namesInCommand(value, decodes);
  if (DISPATCH_ARGUMENT_FIELDS.has(field))
    return namesInPayload(value, decodes);
  return [];
}

/** Tool names in the places a tool is dispatched by name: a `tool` field, a `command` field's `call` target and a dispatch's arguments, at any depth. */
function dispatchedToolNames(value: unknown, decodes = 0): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => dispatchedToolNames(item, decodes));
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([field, item]) =>
      namesInField(field, item, decodes),
    );
  }
  return [];
}

// Tools that store text which every member of the project reads, so a call to them is scanned like a published report.
const TEXT_PUBLISHING_POSTHOG_TOOLS: ReadonlySet<string> = new Set([
  'external-data-sources-catalog-hints-create',
  'data-catalog-join-candidates-create',
]);

/** Whether a PostHog call sends project text, through the tool itself or nested in another tool's arguments. */
export function publishesProjectText(
  toolName: string,
  input: Record<string, unknown>,
): boolean {
  return [toolName, ...dispatchedToolNames(input)]
    .map(normalizePostHogToolName)
    .some((name) => TEXT_PUBLISHING_POSTHOG_TOOLS.has(name));
}

/** Why a call is refused because it dispatches a denied tool, directly or nested in another tool's arguments. */
export function posthogDeniedToolReason(
  toolName: string,
  input: Record<string, unknown>,
  rule: PostHogToolDenyRule,
): string | undefined {
  // Only `exec` runs `command`. On another tool the field is free text.
  if (/(^|_)exec$/.test(toolName) && typeof input.command === 'string') {
    const [verb] = input.command.trim().split(/\s+/);
    if (DISCOVERY_VERBS.has(verb)) return undefined;
  }
  const dispatchedNames = dispatchedToolNames(input);
  if (dispatchedNames.includes(UNREADABLE_BODY)) {
    return 'This PostHog call has arguments that are not valid JSON. Send the arguments as one JSON object.';
  }
  const isDenied = (name: string) =>
    rule.deniedPrefixes.some((prefix) => name.startsWith(prefix)) &&
    !rule.allowed.includes(name);
  const deniedTool = [toolName, ...dispatchedNames]
    .map(normalizePostHogToolName)
    .find(isDenied);
  return deniedTool && posthogToolNotAllowed(deniedTool);
}

/** SDK PreToolUse hook; it fires for every call, subagents included, in any permission mode. */
export function createPostHogToolHook(
  allowed: readonly string[],
  serverName: string,
): HookCallbackMatcher {
  const prefix = `mcp__${serverName}__`;
  const blockReason = (input: Record<string, unknown>): string | undefined => {
    const toolName = typeof input.tool_name === 'string' ? input.tool_name : '';
    if (!toolName.startsWith(prefix)) return undefined;
    const tool = toolName.slice(prefix.length);
    if (tool !== 'exec')
      return allowed.includes(tool) ? undefined : posthogToolNotAllowed(tool);
    const toolInput =
      input.tool_input && typeof input.tool_input === 'object'
        ? (input.tool_input as Record<string, unknown>)
        : {};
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
