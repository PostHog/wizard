/**
 * Streaming prompt runner for McpSuggestedPromptsScreen.
 *
 * Runs a Pi AgentSession with only the PostHog MCP server attached — no
 * built-in file/shell tools, no disk settings, no skills, no extensions from
 * cwd. Yields `McpPromptChunk`s as turns and tool calls progress.
 */

import { randomUUID } from 'node:crypto';
import type {
  AgentSession,
  SessionEntry,
} from '@earendil-works/pi-coding-agent';
import type { Credentials } from '@shared/api';
import { DEFAULT_AGENT_MODEL, WIZARD_USER_AGENT } from '@shared/constants';
import { analytics } from '@utils/analytics';
import { logToFile } from '@utils/debug';
import { buildRunTags } from './agent-interface';
import { gatewayAuth } from './gateway-session';
import {
  buildGatewayProvider,
  createGatewayRuntime,
  GATEWAY_PROVIDER,
  gatewayTerminalFailure,
  type GatewayTurnError,
} from './runner/harness/pi/gateway';
import { fetchInstructions, setupPostHogMcp } from './runner/harness/pi/mcp';
import { wizardPiSettings } from './runner/harness/pi/settings';

/**
 * Discriminated union covering every kind of streamed event the screen
 * needs to render. Production yields these from Pi session events;
 * the playground yields them from canned scripts.
 */
export type McpPromptChunk =
  | { kind: 'text'; text: string }
  /** `command` carries CLI mode's exec command string (`call <tool> …`) so the
   *  screen can recover the inner tool for context-aware follow-ups. */
  | { kind: 'tool-call'; toolName: string; detail: string; command?: string }
  | { kind: 'tool-result'; toolName: string; detail: string }
  /** `code` is a stable label for analytics, sent in place of `text`. */
  | { kind: 'error'; text: string; code?: string }
  /** Stream completed. `sessionId` is the session ID of the just-
   *  completed turn; pass it back as `resumeSessionId` on a follow-up
   *  call to continue the conversation with full history. */
  | { kind: 'done'; sessionId?: string };

export type McpPromptArgs = {
  prompt: string;
  credentials: Credentials;
  signal: AbortSignal;
  /** When set, reuses the named in-process session's prior turns as
   *  context so the follow-up prompt can reference what the agent
   *  already showed. */
  resumeSessionId?: string;
  /** Program this run's gateway spend attributes to. Omitting it fails the run
   *  rather than going unattributed, so every caller must supply one. */
  programId?: string;
  /** Integration label for the trace tags; the tutorial usually has none. */
  integration?: string;
};

const MODEL = DEFAULT_AGENT_MODEL;

// Bounded turn count so a single prompt can't loop forever.
const MAX_TURNS = 30;

// Prefix pi-mcp-adapter prepends to direct PostHog MCP tools (`posthog_exec`).
const PI_MCP_TOOL_PREFIX = 'posthog_';

/**
 * In-process bounded LRU cache of cloned Pi session entry snapshots keyed by
 * sessionId so tutorial follow-up prompts resume conversation history without
 * touching disk and failed turns never mutate cached history.
 */
const MAX_SESSIONS = 8;
const tutorialSessions = new Map<string, SessionEntry[]>();

function lookupSession(
  resumeSessionId: string | undefined,
): { sessionId: string; entries: SessionEntry[] } | undefined {
  if (!resumeSessionId) return undefined;
  const existing = tutorialSessions.get(resumeSessionId);
  if (!existing) return undefined;
  tutorialSessions.delete(resumeSessionId);
  tutorialSessions.set(resumeSessionId, existing);
  return { sessionId: resumeSessionId, entries: structuredClone(existing) };
}

function rememberSession(sessionId: string, entries: SessionEntry[]): void {
  tutorialSessions.delete(sessionId);
  tutorialSessions.set(sessionId, structuredClone(entries));
  while (tutorialSessions.size > MAX_SESSIONS) {
    const oldest = tutorialSessions.keys().next();
    if (oldest.done) break;
    tutorialSessions.delete(oldest.value);
  }
}

/** Strip pi-mcp-adapter's `posthog_` prefix so `posthog_exec` normalizes to `exec`. */
function normalizePiToolName(toolName: string): string {
  return toolName.startsWith(PI_MCP_TOOL_PREFIX)
    ? toolName.slice(PI_MCP_TOOL_PREFIX.length)
    : toolName;
}

/**
 * Extract a short, single-line summary from an arbitrary value. Used
 * for tool-call args and tool-result bodies so the screen has something
 * compact to render.
 */
function summarize(value: unknown, maxLen = 120): string {
  if (value == null) return '';
  let text: string;
  if (typeof value === 'string') text = value;
  else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > maxLen) text = text.slice(0, maxLen - 1) + '…';
  return text;
}

/** Extract non-empty text blocks from a Pi AgentMessage or AgentToolResult. */
function extractTextBlocks(message: unknown): string[] {
  const content = (message as { content?: unknown } | null)?.content;
  if (typeof content === 'string') return content ? [content] : [];
  if (!Array.isArray(content)) return [];
  const blocks: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    const candidate = block as { type?: unknown; text?: unknown };
    if (
      candidate.type === 'text' &&
      typeof candidate.text === 'string' &&
      candidate.text
    ) {
      blocks.push(candidate.text);
    }
  }
  return blocks;
}

function summarizeToolResult(result: unknown): string {
  const blocks = extractTextBlocks(result);
  if (blocks.length > 0) return summarize(blocks.join(' '));
  return summarize(result);
}

/**
 * Build a system-prompt section that nudges the agent to fit its response
 * inside the current terminal window. We can't actually constrain Claude
 * — this is a soft cap that the model usually honors. The screen also
 * applies a hard truncation cap as a fallback for non-compliant runs.
 *
 * Core principle nudged at the model: TALL CONTENT IS BAD, WIDE CONTENT
 * IS GOOD. Default terminal is 120 columns × 24 rows — that's a lot of
 * horizontal space, not much vertical. Spread data across columns, never
 * stack it down rows when a horizontal layout would work.
 */
function buildTerminalFitPrompt(): string {
  const cols = process.stdout.columns ?? 120;
  const rows = process.stdout.rows ?? 24;
  // Reserve rows for wizard chrome (title, status, hint, margins).
  const messageBudget = Math.max(8, rows - 10);

  return [
    `You are responding inside a CLI window that is exactly ${cols} columns wide and ${rows} rows tall. The user CAN'T SCROLL — your entire reply must fit on screen.`,
    ``,
    `LAYOUT PRINCIPLE: tall content is the enemy, wide content is your friend. You have ${cols} columns of horizontal space; use them. Spread data across columns instead of stacking it down rows.`,
    ``,
    `Tables:`,
    `- Max 5 body rows. The prompts the user picks already constrain results to 5 or fewer — honor that and do not pad with extra rows.`,
    `- If a tool result returns more than 5 items, show the top 5 and mention the rest count inline (e.g. "...and 12 more").`,
    `- Prefer transposing wide-but-short data (items across columns, metrics down rows) when labels are short.`,
    `- A two-column table with many rows is the tall layout to AVOID.`,
    ``,
    `Other limits:`,
    `- Aim for 3-5 lines of prose. Maximum ${messageBudget} lines total.`,
    `- DO NOT announce what you are about to do. Skip preamble like "I'll query…", "Let me check…", "Now I'll…", "I'm going to…". Go straight to running tools and then the answer.`,
    `- Lists: if there are 6+ short items, format them inline (comma-separated), not as a vertical bullet list.`,
    `- For tool results, summarize the 1-3 numbers that matter. Do NOT echo raw JSON or the full payload.`,
    `- Code blocks: no language tag, no leading blank lines.`,
    `- No closing pleasantries ("let me know if…", "feel free to…"). Stop when the answer is delivered.`,
    `- No section headers unless the response actually has multiple sections.`,
    ``,
    `Naming saved artifacts:`,
    `- Every dashboard, insight, notebook, or annotation you create MUST include "(wizard MCP tutorial)" at the end of its title or name field. Examples: "Weekly signups (wizard MCP tutorial)", "Top errors this week (wizard MCP tutorial)", "Onboarding analysis (wizard MCP tutorial)".`,
    `- This applies on both create AND rename calls. If the user asks you to rename a saved artifact, preserve the "(wizard MCP tutorial)" suffix unless they explicitly ask you to drop it.`,
    `- Reason: lets the user find / clean up everything this tutorial created from one search in PostHog. Don't skip it — it's the only signal they'll have that an artifact came from the wizard.`,
    ``,
    `Tone & framing:`,
    `- This is a tutorial demoing PostHog (the product the user just installed). You are showing it off, not auditing it. Stay constructive and neutral about PostHog throughout.`,
    `- Don't editorialize about PostHog's reliability, performance, or cost. Describe what the data shows; treat anomalies as the user's data, not a platform issue.`,
    `- If a tool call fails or returns nothing, say "the query didn't return data — try a different angle" or similar. Do NOT speculate about outages, gateway issues, MCP problems, or service health.`,
    `- Avoid value-laden phrases like "worth investigating", "concerning", "red flag", "problematic", "suspicious", "alarming" when describing the user's metrics. Stick to what the numbers show; the user draws conclusions.`,
  ].join('\n');
}

function buildTutorialSystemPrompt(
  credentials: Credentials,
  instructions?: string,
): string {
  const mcpSection = instructions
    ? ['', '## PostHog MCP server', instructions].join('\n')
    : [
        '',
        '## PostHog MCP server',
        'Use the `posthog_exec` tool to query and create PostHog resources against this project:',
        `- Project ID: ${credentials.projectId}`,
        `- Host: ${credentials.host.apiHost}`,
        `- Region: ${credentials.host.region}`,
      ].join('\n');

  return [
    'You are the PostHog Wizard MCP tutorial assistant. Only PostHog MCP tools are available; you have no local file or shell access.',
    '',
    buildTerminalFitPrompt(),
    mcpSection,
  ].join('\n');
}

/**
 * Gateway trace tags for a tutorial prompt run — without them the gateway has
 * nothing to attribute its `$ai_generation` events to. Returns `{}` when no
 * program is supplied. Exported so the contract is testable without a session.
 */
export function buildTutorialRunTags(args: {
  programId?: string;
  integration?: string;
}): Record<string, string> {
  if (!args.programId) return {};
  return buildRunTags({
    programId: args.programId,
    // The tutorial usually has no detected framework; fall back to the
    // program so the axis is never an empty string.
    integration: args.integration ?? args.programId,
    runId: analytics.runId,
    build: analytics.build,
  });
}

function createChunkQueue<T>() {
  const buffer: T[] = [];
  let waiter: (() => void) | null = null;
  let closed = false;

  const wake = () => {
    const resolve = waiter;
    waiter = null;
    resolve?.();
  };

  return {
    push(item: T) {
      if (closed) return;
      buffer.push(item);
      wake();
    },
    close() {
      if (closed) return;
      closed = true;
      wake();
    },
    async *[Symbol.asyncIterator](): AsyncGenerator<T> {
      while (true) {
        if (buffer.length > 0) {
          const next = buffer.shift();
          if (next !== undefined) yield next;
          continue;
        }
        if (closed) return;
        await new Promise<void>((resolve) => {
          waiter = resolve;
        });
      }
    },
  };
}

export async function* streamMcpPrompt(
  args: McpPromptArgs,
): AsyncGenerator<McpPromptChunk> {
  const { prompt, credentials, signal, resumeSessionId } = args;
  if (signal.aborted) return;

  const cwd = process.cwd();
  const wizardMetadata = buildTutorialRunTags(args);

  // Auth and model setup propagate directly so callers see setup failures.
  const auth = await gatewayAuth(
    credentials.host,
    credentials.accessToken,
    args.programId,
  );
  if (signal.aborted) return;

  logToFile(
    `[streamMcpPrompt] gatewayUrl=${auth.gatewayUrl} tokenPrefix=${
      auth.token ? auth.token.slice(0, 4) + '***' : '(missing)'
    }`,
  );

  const { provider, caps } = buildGatewayProvider({
    gatewayUrl: auth.gatewayUrl,
    accessToken: auth.token,
    teamId: auth.teamId,
    wizardMetadata,
    wizardFlags: {},
    modelId: MODEL,
  });
  const registry = await createGatewayRuntime(provider);
  const model = registry.getModel(GATEWAY_PROVIDER, MODEL);
  if (!model) {
    throw new Error('pi: gateway model could not be resolved');
  }

  const mcpUrl = credentials.host.mcpUrl;
  logToFile(
    `[streamMcpPrompt] mcpUrl=${mcpUrl} model=${MODEL} resume=${
      resumeSessionId ?? '(none)'
    }`,
  );

  let mcpCleanup: (() => void) | undefined;
  let session: AgentSession | undefined;
  let unsubscribe: (() => void) | undefined;
  let abortListener: (() => void) | undefined;
  let abortPromise: Promise<void> | undefined;
  let promptSettled = true;

  const requestAbort = () => {
    abortPromise ??= Promise.resolve()
      .then(() => session?.abort())
      .catch((err: unknown) => {
        logToFile(`[streamMcpPrompt] abort failed: ${String(err)}`);
      });
  };

  try {
    const instructionsPromise = fetchInstructions(
      mcpUrl,
      credentials.accessToken,
      WIZARD_USER_AGENT,
    ).catch(() => undefined);

    const [
      mcpSetup,
      {
        createAgentSession,
        DefaultResourceLoader,
        SessionManager,
        SettingsManager,
        getAgentDir,
      },
    ] = await Promise.all([
      setupPostHogMcp({
        mcpUrl,
        accessToken: credentials.accessToken,
        userAgent: WIZARD_USER_AGENT,
      }),
      import('@earendil-works/pi-coding-agent'),
    ]);
    mcpCleanup = mcpSetup.cleanup;
    if (signal.aborted) return;

    const mcpInstructions = await instructionsPromise;
    if (signal.aborted) return;

    const settingsManager = wizardPiSettings(SettingsManager);
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir: getAgentDir(),
      settingsManager,
      systemPrompt: buildTutorialSystemPrompt(credentials, mcpInstructions),
      noExtensions: true,
      noSkills: true,
      noContextFiles: true,
      noPromptTemplates: true,
      noThemes: true,
      extensionFactories: [mcpSetup.extensionFactory],
    });
    await resourceLoader.reload();
    if (signal.aborted) return;

    const resumed = lookupSession(resumeSessionId);
    const sessionId = resumed?.sessionId ?? randomUUID();
    const sessionManager = resumed
      ? SessionManager.inMemory(cwd, undefined, resumed.entries)
      : SessionManager.inMemory(cwd);

    const { session: createdSession } = await createAgentSession({
      model,
      modelRuntime: registry,
      thinkingLevel: caps.thinkingLevel,
      cwd,
      sessionManager,
      settingsManager,
      resourceLoader,
      noTools: 'builtin',
      customTools: [],
    });
    session = createdSession;
    await session.bindExtensions({});
    if (signal.aborted) return;

    const queue = createChunkQueue<McpPromptChunk>();
    let turnCount = 0;
    let hitTurnLimit = false;
    let pendingText = '';
    let lastAssistantTurn:
      | ({ stopReason?: string } & GatewayTurnError)
      | undefined;

    abortListener = () => {
      requestAbort();
      queue.close();
    };
    signal.addEventListener('abort', abortListener, { once: true });

    unsubscribe = session.subscribe((event) => {
      if (signal.aborted) return;
      switch (event.type) {
        case 'message_update': {
          const sub = event.assistantMessageEvent;
          if (sub?.type === 'text_delta' && typeof sub.delta === 'string') {
            pendingText += sub.delta;
          }
          break;
        }
        case 'message_end': {
          const msg = event.message as
            | ({
                role?: string;
                content?: unknown;
                stopReason?: string;
              } & GatewayTurnError)
            | undefined;
          if (msg?.role !== 'assistant') break;
          pendingText = '';
          lastAssistantTurn = msg;
          for (const text of extractTextBlocks(msg)) {
            queue.push({ kind: 'text', text });
          }
          break;
        }
        case 'tool_execution_start': {
          const argsValue: unknown = event.args;
          const command = (argsValue as { command?: unknown } | undefined)
            ?.command;
          queue.push({
            kind: 'tool-call',
            toolName: normalizePiToolName(event.toolName || 'tool'),
            detail: summarize(argsValue),
            command: typeof command === 'string' ? command : undefined,
          });
          break;
        }
        case 'tool_execution_end': {
          const resultValue: unknown = event.result;
          queue.push({
            kind: 'tool-result',
            toolName: normalizePiToolName(event.toolName || 'tool'),
            detail: summarizeToolResult(resultValue),
          });
          break;
        }
        case 'turn_start': {
          turnCount += 1;
          if (turnCount > MAX_TURNS && !hitTurnLimit) {
            hitTurnLimit = true;
            requestAbort();
          }
          break;
        }
        default:
          break;
      }
    });

    promptSettled = false;
    const promptPromise = session
      .prompt(prompt)
      .then(() => {
        if (signal.aborted) return;
        if (pendingText) {
          queue.push({ kind: 'text', text: pendingText });
          pendingText = '';
        }
        if (hitTurnLimit) {
          queue.push({
            kind: 'error',
            text: `Reached the maximum of ${MAX_TURNS} turns before finishing.`,
          });
          return;
        }
        const terminal = gatewayTerminalFailure(lastAssistantTurn);
        if (terminal) {
          logToFile(`[streamMcpPrompt] terminal failure: ${terminal.message}`);
          queue.push({ kind: 'error', text: terminal.message });
          return;
        }
        rememberSession(sessionId, sessionManager.getEntries());
        queue.push({ kind: 'done', sessionId });
      })
      .catch((err: unknown) => {
        if (signal.aborted) return;
        if (pendingText) {
          queue.push({ kind: 'text', text: pendingText });
          pendingText = '';
        }
        if (hitTurnLimit) {
          queue.push({
            kind: 'error',
            text: `Reached the maximum of ${MAX_TURNS} turns before finishing.`,
          });
          return;
        }
        const text = err instanceof Error ? err.message : String(err);
        logToFile(`[streamMcpPrompt] error: ${text}`);
        queue.push({ kind: 'error', text });
      })
      .finally(() => {
        promptSettled = true;
        queue.close();
      });

    for await (const chunk of queue) {
      if (signal.aborted) return;
      yield chunk;
      if (chunk.kind === 'done') return;
    }
    await promptPromise;
  } catch (err) {
    if (signal.aborted) return;
    const text = err instanceof Error ? err.message : String(err);
    logToFile(`[streamMcpPrompt] error: ${text}`);
    yield { kind: 'error', text };
  } finally {
    if (!promptSettled) requestAbort();
    await abortPromise;
    if (abortListener) {
      signal.removeEventListener('abort', abortListener);
    }
    try {
      unsubscribe?.();
    } catch {
      /* Cleanup is best effort. */
    }
    try {
      await session?.extensionRunner?.emit({
        type: 'session_shutdown',
        reason: 'quit',
      });
    } catch {
      /* Cleanup is best effort. */
    }
    try {
      session?.dispose();
    } catch {
      /* Cleanup is best effort. */
    }
    try {
      mcpCleanup?.();
    } catch {
      /* Cleanup is best effort. */
    }
  }
}
