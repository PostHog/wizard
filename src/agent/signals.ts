/**
 * Agent signal vocabulary — the marker strings the agent emits and the error
 * taxonomy the runner returns. Kept as a dependency-free leaf module so both
 * `agent-interface.ts` and `output-signals.ts` can import it without a cycle.
 */

export const AgentSignals = {
  /** Signal emitted when the agent reports progress to the user */
  STATUS: '[STATUS]',
  /** Signal emitted when the agent cannot access the PostHog MCP server */
  ERROR_MCP_MISSING: '[ERROR-MCP-MISSING]',
  /** Signal emitted when the agent cannot access the setup resource */
  ERROR_RESOURCE_MISSING: '[ERROR-RESOURCE-MISSING]',
  /**
   * Signal emitted when `install_skill` failed and the agent is continuing
   * the integration WITHOUT the skill (best-effort from its own knowledge).
   * Format: "[SKILL-INSTALL-FAILED] <skill id — reason>". Non-fatal by
   * design: a freestyled integration beats an outright failure, but the run
   * must be measurable — the runner captures it as an analytics event.
   */
  SKILL_INSTALL_FAILED: '[SKILL-INSTALL-FAILED]',
  /**
   * Signal emitted when the agent cannot complete the program and is
   * aborting intentionally (distinct from errors). Format: "[ABORT] <reason>".
   * Programs can declare an onAbort handler to render a custom screen.
   */
  ABORT: '[ABORT]',
  /**
   * The AI gateway's refusal marker. A reply that starts with
   * "[posthog:abort] <reason>" is a refusal, and the run ends as an abort.
   * The marker elsewhere in a reply is ordinary text.
   */
  POLICY_ABORT: '[posthog:abort]',
  /** Signal emitted when the agent provides a remark about its run */
  WIZARD_REMARK: '[WIZARD-REMARK]',
  /** Signal prefix for benchmark logging */
  BENCHMARK: '[BENCHMARK]',
  /**
   * Signal emitted when the agent has created a PostHog dashboard for the
   * user. Format: `[DASHBOARD_URL] <full https url>`. The URL is captured
   * onto `session.dashboardUrl` and surfaced by programs in their outro.
   */
  DASHBOARD_URL: '[DASHBOARD_URL]',
  /**
   * Signal emitted when the agent has uploaded a report to a PostHog
   * notebook. Format: `[NOTEBOOK_URL] <full https url>`. The URL is captured
   * onto `session.notebookUrl` and surfaced by programs in their outro.
   */
  NOTEBOOK_URL: '[NOTEBOOK_URL]',
} as const;

export type AgentSignal = (typeof AgentSignals)[keyof typeof AgentSignals];

/**
 * The reason of a reply that starts with the policy abort marker, or undefined
 * for any other reply. The marker ends at a non-word character or the end of
 * the text, and the reason is the rest of that first line.
 */
export function policyAbortReason(text: string): string | undefined {
  const reply = text.trimStart();
  if (!reply.startsWith(AgentSignals.POLICY_ABORT)) return undefined;
  const rest = reply.slice(AgentSignals.POLICY_ABORT.length);
  if (/^\w/.test(rest)) return undefined;
  return rest.split('\n')[0].trim() || 'The AI gateway refused this request';
}

/**
 * The reason on the first `[ABORT]` line of the text, or undefined when there is
 * none. Programs match it with anchored regexes, so the markdown, quotes, colon,
 * and trailing period a model may wrap around the reason are stripped.
 */
export function abortReason(text: string): string | undefined {
  const raw = text.match(/\[ABORT\]:?\s*(.+?)(?:\r?\n|$)/)?.[1].trim();
  if (!raw) return undefined;
  return raw.replace(/^[\s`*_"']+|[\s`*_"'.]+$/g, '') || raw;
}

/** Reads a program abort marker outside Markdown blockquotes and code fences. */
export function standaloneAbortReason(text: string): string | undefined {
  let openFence: string | undefined;
  let bareMarker: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    const fence = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (openFence) {
      if (fence?.[1].startsWith(openFence) && !fence[2].trim()) {
        openFence = undefined;
      }
      continue;
    }
    if (fence || /^\s*>/.test(line)) {
      openFence = fence?.[1];
      bareMarker = undefined;
      continue;
    }
    if (/^[ \t`*_]*\[ABORT\]/.test(line)) {
      const reason = abortReason(line);
      if (reason) return reason;
      bareMarker = line;
    } else if (bareMarker && line.trim()) {
      return abortReason(bareMarker + '\n' + line);
    }
  }
  return undefined;
}

/**
 * End-of-run reflection ask, shared by both harnesses so remarks are
 * comparable. The format clause comes FIRST and nothing trails the marker —
 * literal models (gpt-5-mini) echo whatever text follows it. The parser also
 * drops remarks that quote this instruction (see AgentOutputSignals.remark).
 */
export const REMARK_INSTRUCTION = `Reply with a single line that starts with ${AgentSignals.WIZARD_REMARK} and no other lines. In that line, state briefly what information or guidance would have been useful to have in the integration prompt or documentation for this run — specifically anything that would have prevented tool failures, erroneous edits, or other wasted turns.`;

/**
 * First prompt of a session resumed after a mid-run re-mint. The transcript
 * carries the work so far; the model only needs to pick it up.
 */
export const RESUME_INSTRUCTION =
  'Your previous request failed with a transient gateway authentication error that has since been fixed. Continue the task from where you left off.';

/**
 * Error types that can be returned from agent execution.
 * These correspond to the error signals that the agent emits.
 */
export enum AgentErrorType {
  /** The configured run deadline elapsed and the SDK query was aborted */
  AGENTIC_DETECTION_TIMEOUT = 'WIZARD_AGENTIC_DETECTION_TIMEOUT',
  /** Agent could not access the PostHog MCP server */
  MCP_MISSING = 'WIZARD_MCP_MISSING',
  /** Agent could not access the setup resource */
  RESOURCE_MISSING = 'WIZARD_RESOURCE_MISSING',
  /** API rate limit exceeded */
  RATE_LIMIT = 'WIZARD_RATE_LIMIT',
  /** Generic API error */
  API_ERROR = 'WIZARD_API_ERROR',
  /** YARA scanner detected a security violation */
  YARA_VIOLATION = 'WIZARD_YARA_VIOLATION',
  /** Decision-model scan triage exhausted the run token's decision cap */
  DECISION_CAP = 'WIZARD_DECISION_CAP',
  /** Agent intentionally aborted the program (emitted [ABORT] <reason>) */
  ABORT = 'WIZARD_ABORT',
  /** Agent ended without making a single tool call — a no-op run that did no work */
  NO_PROGRESS = 'WIZARD_NO_PROGRESS',
  /** A schema-bound run ended without output matching its schema */
  INVALID_STRUCTURED_OUTPUT = 'WIZARD_INVALID_STRUCTURED_OUTPUT',
  /** Agent acted but stopped short — planned tasks left open and/or no skill installed */
  INCOMPLETE_TASKS = 'WIZARD_INCOMPLETE_TASKS',
}
