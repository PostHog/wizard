/**
 * The audit checks a subagent resolves. The program's subagent prompt defines
 * its role and grants `audit_resolve_checks`. The ledger alone says what is resolved.
 */

import path from 'path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { AUDIT_CHECKS_FILE, type AuditStatus } from '@shared/audit-ledger';
import { parseAgentPrompt } from '../../../agent-prompt-loader';
import { readLedger } from '../../../tools/tools';

const RESOLVE_CHECKS = 'audit_resolve_checks';

/** The checks one subagent was dispatched with. */
export interface CheckAssignment {
  systemPrompt: string;
  tool: ToolDefinition;
  /** The assigned ids with no result yet. A lost ledger holds no results. */
  pending(): string[];
}

/** Turns a dispatch's check ids into an assignment. Throws on an id that is not pending. */
export type AssignChecks = (checks: readonly string[]) => CheckAssignment;

export function createCheckAssigner(ctx: {
  /** The program's `subagentPrompt`. */
  prompt: string;
  cwd: string;
  /** The run's own wizard tools, so every subagent writes the ledger under one mutex. */
  tools: readonly ToolDefinition[];
}): AssignChecks {
  const definition = parseAgentPrompt(ctx.prompt, 'subagent');
  const resolveChecks = ctx.tools.find(
    ({ name }) =>
      name === RESOLVE_CHECKS && definition.allowedTools.includes(name),
  );
  if (!resolveChecks) {
    throw new Error(`The subagent prompt does not grant ${RESOLVE_CHECKS}.`);
  }

  const statuses = () =>
    new Map<string, AuditStatus>(
      readLedger(path.join(ctx.cwd, AUDIT_CHECKS_FILE)).map((c) => [
        c.id,
        c.status,
      ]),
    );

  return (checks) => {
    const ledger = statuses();
    const invalid = checks.filter((id) => ledger.get(id) !== 'pending');
    if (invalid.length > 0) {
      throw new Error(
        `Not dispatched. These are not pending audit checks: ${invalid.join(
          ', ',
        )}.`,
      );
    }
    const pending = () => {
      const now = statuses();
      return checks.filter((id) => (now.get(id) ?? 'pending') === 'pending');
    };
    return {
      systemPrompt: `${definition.body}\n\nYour checks: ${checks.join(', ')}.`,
      pending,
      tool: {
        ...resolveChecks,
        async execute(id, args, ...rest) {
          const { updates } = args as { updates: { id: string }[] };
          const stray = updates
            .map((update) => update.id)
            .filter((check) => !checks.includes(check));
          if (stray.length > 0) {
            throw new Error(
              `Nothing was saved. Not your checks: ${stray.join(
                ', ',
              )}. Yours: ${checks.join(', ')}.`,
            );
          }
          const result = await resolveChecks.execute(id, args, ...rest);
          const left = pending();
          if (left.length === 0) return result;
          const note = `Still pending: ${left.join(', ')}.`;
          return {
            ...result,
            content: [...result.content, { type: 'text', text: note }],
          };
        },
      },
    };
  };
}
