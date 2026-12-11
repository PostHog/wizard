/**
 * A subagent's only way into PostHog: one tool that calls a fixed list of
 * PostHog MCP tools. The parent's `posthog_exec` comes from an extension that
 * subagents never load, so without this a subagent's results reach PostHog only
 * when the parent copies them into its own call, and the parent drops most of
 * a large result.
 */

import { Type } from 'typebox';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { VERSION } from '@shared/version';
import { logToFile } from '@utils/debug';
import { SUBAGENT_POSTHOG_TOOL } from '../../../posthog-tool-policy';

export interface SubagentPosthogContext {
  mcpUrl: string;
  userAgent: string;
  /** Read on each call, so a call after a token rotation uses the new token. */
  accessToken: () => Promise<string>;
  /** The PostHog MCP tools this subagent may call. */
  allowed: readonly string[];
}

function text(s: string): {
  content: [{ type: 'text'; text: string }];
  details: unknown;
} {
  return { content: [{ type: 'text', text: s }], details: {} };
}

function resultText(result: unknown): string {
  const content = (result as { content?: unknown })?.content;
  if (!Array.isArray(content)) return '';
  return content
    .map((c) => {
      const block = c as { type?: string; text?: unknown };
      return block?.type === 'text' && typeof block.text === 'string'
        ? block.text
        : '';
    })
    .join('');
}

/** The `exec` command for one call. The input is JSON, so it cannot add a second command or a flag. */
export function execCommand(tool: string, input: unknown): string {
  return `call --json ${tool} ${JSON.stringify(input)}`;
}

export function createSubagentPosthogTool(
  ctx: SubagentPosthogContext,
): ToolDefinition {
  const allowed = [...ctx.allowed];
  return defineTool({
    name: SUBAGENT_POSTHOG_TOOL,
    label: 'Call a PostHog tool',
    description: `Call one PostHog MCP tool with a JSON input. Only these tools are available: ${allowed.join(
      ', ',
    )}. Returns the tool's JSON result.`,
    promptSnippet: `${SUBAGENT_POSTHOG_TOOL}(tool, input) — call ${allowed.join(
      ' or ',
    )}`,
    parameters: Type.Object({
      tool: Type.Union(
        allowed.map((name) => Type.Literal(name)),
        {
          description: 'The PostHog MCP tool to call',
        },
      ),
      input: Type.Record(Type.String(), Type.Unknown(), {
        description: "The tool's input, as its schema defines it",
      }),
    }),
    async execute(_id, args, signal) {
      // The schema already limits `tool`; this check keeps the limit if a caller skips validation.
      if (!allowed.includes(args.tool)) {
        throw new Error(
          `${String(args.tool)} is not available. Use one of: ${allowed.join(
            ', ',
          )}.`,
        );
      }
      const client = new Client({ name: 'posthog-wizard', version: VERSION });
      try {
        const transport = new StreamableHTTPClientTransport(
          new URL(ctx.mcpUrl),
          {
            requestInit: {
              headers: {
                Authorization: `Bearer ${await ctx.accessToken()}`,
                'User-Agent': ctx.userAgent,
              },
            },
          },
        );
        await client.connect(transport, { signal });
        // The handshake can end after a cancel, and the call would still write.
        signal?.throwIfAborted();
        const result = await client.callTool(
          {
            name: 'exec',
            arguments: { command: execCommand(args.tool, args.input) },
          },
          undefined,
          { signal },
        );
        const body = resultText(result);
        logToFile(
          `[pi] subagent ${SUBAGENT_POSTHOG_TOOL} ${String(args.tool)} → ${
            body.length
          } chars${result.isError ? ' (error)' : ''}`,
        );
        if (result.isError)
          throw new Error(body || `${String(args.tool)} failed.`);
        return text(body);
      } finally {
        await client.close().catch(() => undefined);
      }
    },
  });
}
