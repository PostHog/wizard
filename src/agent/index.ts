/**
 * Public entry of the agent. Code outside `src/agent` imports runtime values
 * from here and types from `./types`; deeper imports fail `pnpm typecheck`.
 * Keep this list to what callers use, and keep it cheap:
 * the startup chunk imports this module, so anything re-exported here loads
 * before the wizard does any work. Heavy paths stay behind a lazy import.
 */
import type { LLMProvider } from '@posthog/warlock';

/**
 * The agent's contract: the one way to run it, the marker strings
 * program prompts embed, and the tool ids programs put in allowedTools and
 * disallowedTools.
 */
export type * from './types';
export { runAgent, RunOutcome } from './runner';
export { AgentSignals } from './signals';
export { gatewayAuth, isTrustedGatewayUrl } from './gateway-session';
export { WIZARD_TOOL_NAMES } from './tools';

/** The binding a program gets when it declares none. */
export { DEFAULT_BINDING } from './runner';
/** Whether a model or effort set in code is one the wizard accepts, and the reader that finds them in a prompt. */
export {
  isRegisteredModel,
  isSendableEffort,
} from './runner/switchboard/models';
export { readPromptFrontmatter } from './prompt-frontmatter';

/** What a scan's matches decide: end the session or only warn. The Warlock release gate reads it. */
export { scanVerdict } from './yara-policy';

/**
 * The scan a freshly installed skill directory goes through: a returned reason
 * means it is poisoned. Callers of `downloadSkill` inject it, since @shared
 * cannot import @agent. It loads the scanner on first call so the startup
 * chunk does not grow.
 */
export async function scanInstalledSkill(
  skillDir: string,
  llmProvider: LLMProvider | undefined,
): Promise<string | null> {
  const yara = await import('./yara-hooks');
  return yara.scanInstalledSkill(skillDir, llmProvider);
}

/**
 * `scanInstalledSkill`'s check for downloaded reference text that goes straight
 * into a prompt: a returned reason means it is poisoned. Rejects when the
 * scanner can't load. It loads the scanner on first call. A match is sent to
 * analytics only with `mayReport`.
 */
export async function scanReferenceText(
  content: string,
  source: string,
  mayReport: boolean,
): Promise<string | null> {
  const yara = await import('./yara-hooks');
  return yara.scanReferenceText(content, source, mayReport);
}

/**
 * Whether the scanner flags repository text bound for a prompt. Rejects when
 * the scanner can't load. It loads the scanner on first call.
 */
export async function isFlaggedInput(content: string): Promise<boolean> {
  const yara = await import('./yara-hooks');
  return yara.isFlaggedInput(content);
}

/**
 * Drop each line of `content` that holds a secret or PII match, before it goes
 * to a model outside an agent run. Rejects when the scanner can't load, so
 * callers fail closed. It loads the scanner on first call.
 */
export async function redactSecretLines(
  content: string,
): Promise<{ text: string; redactedLines: number }> {
  const yara = await import('./yara-hooks');
  return yara.redactSecretLines(content);
}

/**
 * The MCP tutorial's prompt stream: one prompt against the PostHog MCP server,
 * streamed as chunks. `@tools` re-exports it unchanged, and the TUI reaches it
 * only through there. It loads the streaming module on first call so the
 * startup chunk does not grow.
 */
export async function* streamMcpPrompt(
  args: Parameters<typeof import('./mcp-prompt-streaming').streamMcpPrompt>[0],
): AsyncIterable<import('./types').McpPromptChunk> {
  const streaming = await import('./mcp-prompt-streaming');
  yield* streaming.streamMcpPrompt(args);
}
