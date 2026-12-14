/**
 * Controlled subagent dispatch for pi (#526). pi has no native subagent
 * mechanism, so a subagent is a nested `createAgentSession` we construct — which
 * means WE decide its powers, closing the leak the claude-agent-sdk path warns
 * about (it can't propagate the parent's disallowedTools into subagents).
 *
 * Controls on every child:
 *  - the parent's subagent security gate (canUseTool + YARA, fail-closed, no
 *    `rm`) — shared state, so the child shares the tool-call cap and latch;
 *  - a read-only built-in toolset (read/grep/find/ls) plus allowlisted bash —
 *    no write/edit tools;
 *  - no custom tools but the ones the program grants (`extraTools`, such as
 *    `call_posthog_tool`) — no .env writes, and crucially no `dispatch_agent`, so a
 *    child cannot recurse (depth is hard-capped at 1).
 */

import { Type } from 'typebox';
import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { logToFile } from '@utils/debug';
import { AgentSignals, policyAbortReason } from '../../../signals';
import { gatewayTerminalFailure } from './gateway';
import type { SubagentSecurityFactory } from './security';

/**
 * Read-only built-ins a subagent may use. bash is supplied separately as the
 * parent's env-scrubbed tool (below), not the built-in, so a subagent's
 * subprocesses are locked down too.
 */
const SUBAGENT_TOOLS = ['read', 'grep', 'find', 'ls'];

const SUBAGENT_SYSTEM_PROMPT = [
  'You are a read-only research subagent for the PostHog wizard.',
  'You can read and search files and run safe build/inspect shell commands.',
  'You cannot edit files, modify .env, or dispatch further subagents.',
  'Investigate the task you are given and report concise findings as your final message.',
].join('\n');

function text(s: string): {
  content: [{ type: 'text'; text: string }];
  details: unknown;
} {
  return { content: [{ type: 'text', text: s }], details: {} };
}

function extractText(message: unknown): string {
  const content = (message as { content?: unknown })?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((c): c is { type: string; text: string } => {
        const b = c as { type?: string; text?: unknown };
        return b?.type === 'text' && typeof b.text === 'string';
      })
      .map((c) => c.text)
      .join('');
  }
  return '';
}

export interface SubagentContext {
  /** Resolved gateway model (same as the parent). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model: import('@earendil-works/pi-ai').Model<any>;
  /** Runtime holding the gateway provider. */
  modelRuntime: import('@earendil-works/pi-coding-agent').ModelRuntime;
  cwd: string;
  agentDir: string;
  /** The parent's in-memory pi settings, which read no settings file. */
  settingsManager: import('@earendil-works/pi-coding-agent').SettingsManager;
  /** The parent's subagent gate: the same fence and shared state, with no rm. */
  securityFactory: SubagentSecurityFactory;
  /** The parent's env-scrubbed bash, so a subagent's subprocesses are locked down too. */
  bashTool: ToolDefinition;
  /** Tools the program grants its subagents, such as `call_posthog_tool`. Never `dispatch_agent`. */
  extraTools?: readonly ToolDefinition[];
  /** pi SDK entrypoints, already imported by the backend. */
  sdk: {
    createAgentSession: typeof import('@earendil-works/pi-coding-agent')['createAgentSession'];
    DefaultResourceLoader: typeof import('@earendil-works/pi-coding-agent')['DefaultResourceLoader'];
    SessionManager: typeof import('@earendil-works/pi-coding-agent')['SessionManager'];
  };
}

/** How a granted tool reads in the parent's tool description and the child's prompt. */
function grantSummary(tools: readonly ToolDefinition[]): string {
  return tools
    .map(
      (tool) => (tool as { promptSnippet?: string }).promptSnippet ?? tool.name,
    )
    .join('; ');
}

export function createDispatchAgentTool(ctx: SubagentContext): ToolDefinition {
  const grants = grantSummary(ctx.extraTools ?? []);
  // Without the grant in the description, the parent reads "read-only" and does the granted work itself.
  const grantNote = grants
    ? ` The subagent also has these tools, so it can do this work itself: ${grants}.`
    : '';
  return defineTool({
    name: 'dispatch_agent',
    label: 'Dispatch subagent',
    description:
      'Delegate a focused, read-only research subtask to a subagent (e.g. "find where events are captured"). The subagent can read/search files and run safe shell, but CANNOT edit files, change .env, or dispatch further subagents. Returns its findings.' +
      grantNote,
    promptSnippet:
      'dispatch_agent(description, prompt) — delegate a read-only research subtask',
    parameters: Type.Object({
      description: Type.String({ description: 'Short label for the subtask' }),
      prompt: Type.String({ description: 'Full instruction for the subagent' }),
    }),
    // eslint-disable-next-line @typescript-eslint/require-await -- pi tool contract returns a Promise
    async execute(_id, args, signal) {
      const { createAgentSession, DefaultResourceLoader, SessionManager } =
        ctx.sdk;

      const loader = new DefaultResourceLoader({
        cwd: ctx.cwd,
        agentDir: ctx.agentDir,
        settingsManager: ctx.settingsManager,
        systemPrompt: grants
          ? `${SUBAGENT_SYSTEM_PROMPT}\nYou can also use: ${grants}.`
          : SUBAGENT_SYSTEM_PROMPT,
        noExtensions: true,
        noSkills: true,
        noContextFiles: true,
        noPromptTemplates: true,
        noThemes: true,
        extensionFactories: [ctx.securityFactory as (pi: unknown) => void],
      });
      await loader.reload();

      const { session: child } = await createAgentSession({
        model: ctx.model,
        modelRuntime: ctx.modelRuntime,
        cwd: ctx.cwd,
        sessionManager: SessionManager.inMemory(ctx.cwd),
        settingsManager: ctx.settingsManager,
        resourceLoader: loader,
        // pi activates only the tools this list names, custom ones included, so a grant needs its name here.
        tools: [
          ...SUBAGENT_TOOLS,
          ...(ctx.extraTools ?? []).map((tool) => tool.name),
        ],
        // env-scrubbed bash (still allowlist-fenced) and the program's grants
        customTools: [ctx.bashTool, ...(ctx.extraTools ?? [])],
      });

      let result = '';
      let finalTurn:
        | {
            stopReason?: string;
            errorMessage?: string;
            diagnostics?: {
              error?: { name?: string; code?: string | number };
            }[];
          }
        | undefined;
      // A refusal on any turn ends the child, since a later reply would overwrite it.
      let refusal: string | undefined;
      const unsub = child.subscribe((e) => {
        if (e.type === 'message_end') {
          const assistant =
            (e.message as { role?: string })?.role === 'assistant';
          if (assistant) finalTurn = e.message as typeof finalTurn;
          const t = extractText(e.message).trim();
          if (t) result = t;
          const reason = assistant && !refusal && policyAbortReason(t);
          if (reason) {
            refusal = `${AgentSignals.POLICY_ABORT} ${reason}`;
            void child.abort();
          }
        }
      });
      // pi aborts only the session it knows, so a cancel of the parent has to reach the child from here.
      const abortChild = () => void child.abort();
      signal?.addEventListener('abort', abortChild, { once: true });
      logToFile(`[pi] subagent dispatch: ${args.description}`);
      try {
        signal?.throwIfAborted();
        await child.prompt(args.prompt);
        if (refusal) return text(refusal);
        const failure = gatewayTerminalFailure(finalTurn);
        if (failure) throw new Error(`Subagent failed: ${failure.message}`);
      } finally {
        signal?.removeEventListener('abort', abortChild);
        unsub();
      }
      logToFile(`[pi] subagent "${args.description}" → ${result.length} chars`);
      return text(result || 'Subagent completed with no textual result.');
    },
  });
}
