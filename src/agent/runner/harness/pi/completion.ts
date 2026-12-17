import { logToFile } from '@utils/debug';
import {
  triageBudgetSpent,
  type TriageProvider,
} from '@agent/triage-classifier';
import { AgentErrorType } from '../../../signals';
import type { AgentOutputSignals } from '../../../output-signals';
import type { AgentResult } from '../types';

/** Fatal setup signals use the same precedence as the legacy harness. */
export function setupSignalFailure(
  signals: AgentOutputSignals,
): AgentErrorType.MCP_MISSING | AgentErrorType.RESOURCE_MISSING | undefined {
  if (signals.has('MCP_MISSING')) return AgentErrorType.MCP_MISSING;
  if (signals.has('RESOURCE_MISSING')) return AgentErrorType.RESOURCE_MISSING;
  return undefined;
}

/** Which completion guard should fail a pi run, or undefined for a clean finish. */
export function completionFailure(args: {
  toolCalls: number;
  openTasks: boolean;
}): AgentErrorType | undefined {
  // No tool call at all — the project was never touched.
  if (args.toolCalls === 0) return AgentErrorType.NO_PROGRESS;
  // Acted but left tasks in its own plan unfinished (skill install not required).
  if (args.openTasks) return AgentErrorType.INCOMPLETE_TASKS;
  return undefined;
}

/**
 * Which error type a thrown pi run reports.
 *
 * Both pi entry points classified the caught message inline with the same two
 * needles, and both did it *after* firing `agent aborted` — so the event that
 * announces the abort could not name it. Pulling the classification out lets
 * each entry point decide the type first and hand it to the event, and keeps
 * the one rule in one place.
 */
export function runErrorType(
  message: string,
): AgentErrorType.RATE_LIMIT | AgentErrorType.API_ERROR {
  const lower = message.toLowerCase();
  if (lower.includes('rate limit') || lower.includes('429')) {
    return AgentErrorType.RATE_LIMIT;
  }
  return AgentErrorType.API_ERROR;
}

import type { SecurityStop } from './security';

/** Terminal result for a security stop or exhausted decision budget (`'violation'` outranks `'decision_cap'`). */
export function securityStopResult(args: {
  tag: 'pi' | 'pi-task';
  stop?: SecurityStop;
  triageProvider: TriageProvider | undefined;
  blockedCount: number | undefined;
  spinner: { stop(message: string): void };
  captureAborted: (
    failureMode: AgentErrorType,
    source?: 'gateway_policy' | 'decision_cap',
  ) => void;
}): AgentResult {
  const stop =
    args.stop ??
    (triageBudgetSpent(args.triageProvider) ? 'decision_cap' : 'violation');
  const capSpent = stop === 'decision_cap';
  const classification = capSpent
    ? AgentErrorType.DECISION_CAP
    : AgentErrorType.YARA_VIOLATION;
  args.spinner.stop(
    capSpent ? 'Wizard review budget reached' : 'Security violation detected',
  );
  logToFile(
    capSpent
      ? `[${args.tag}] terminated: decision triage cap reached`
      : `[${args.tag}] terminated: YARA violation (blocked ${args.blockedCount} call(s))`,
  );
  args.captureAborted(classification, capSpent ? 'decision_cap' : undefined);
  return { kind: 'failure', classification };
}
