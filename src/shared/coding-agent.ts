/**
 * Whether a coding agent, not a person, is running the Wizard.
 *
 * A copy of hog's detection (`hog/src/core/agent.ts` in PostHog/posthog), so
 * the Wizard and `hog setup` agree on who is at the keyboard. Keep the marker
 * list and the order of the checks in step with hog's.
 */
import { runtimeEnv } from '@env';

type EnvReader = typeof runtimeEnv;
type MarkerKey = Parameters<EnvReader>[0];

// CURSOR_TRACE_ID and REPL_ID are left out on purpose, because people also
// see them in Cursor's and Replit's own terminals.
const AGENT_ENV_MARKERS: ReadonlyArray<
  readonly [envVar: MarkerKey, agent: string]
> = [
  ['CLAUDECODE', 'claude-code'],
  ['CLAUDE_CODE', 'claude-code'],
  ['CODEX_SANDBOX', 'codex'],
  ['CODEX_CI', 'codex'],
  ['CODEX_THREAD_ID', 'codex'],
  ['CURSOR_AGENT', 'cursor'],
  ['GEMINI_CLI', 'gemini-cli'],
  ['CLINE_ACTIVE', 'cline'],
  ['OPENCODE', 'opencode'],
  ['OPENCODE_CLIENT', 'opencode'],
  ['AUGMENT_AGENT', 'augment'],
  ['ANTIGRAVITY_AGENT', 'antigravity'],
  ['COPILOT_MODEL', 'github-copilot'],
  ['COPILOT_ALLOW_ALL', 'github-copilot'],
];

/** The agent names the markers give, for a caller that reports only a fixed set. */
export const KNOWN_CODING_AGENTS: ReadonlySet<string> = new Set(
  AGENT_ENV_MARKERS.map(([, agent]) => agent),
);

/** AI_AGENT is free text the caller chose, so analytics gets only a name from the marker list. */
export function codingAgentForAnalytics(
  agent: string | undefined,
  read: EnvReader = runtimeEnv,
): string {
  if (agent === undefined) return 'none';
  if (agent === 'unknown') return 'unknown';
  if (KNOWN_CODING_AGENTS.has(agent)) return agent;
  const agentFromMarker = AGENT_ENV_MARKERS.find(([envVar]) => read(envVar));
  return agentFromMarker?.[1] ?? 'other';
}

/** Every variable `detectCodingAgent` reads, for a test that has to start from none. */
export const AGENT_ENV_KEYS: readonly MarkerKey[] = [
  'HOG_AGENT',
  'AI_AGENT',
  ...AGENT_ENV_MARKERS.map(([envVar]) => envVar),
];

const TRUE_VALUES = new Set(['1', 'true', 'yes']);
const FALSE_VALUES = new Set(['0', 'false', 'no']);

export interface CodingAgentDetection {
  /** The agent's name, `unknown` when HOG_AGENT forces agent mode, or undefined for a person. */
  agent: string | undefined;
  /** Why: the env var that decided it. */
  reason: string;
  /** True when HOG_AGENT decided it rather than a marker. */
  forced: boolean;
}

export function detectCodingAgent(
  read: EnvReader = runtimeEnv,
): CodingAgentDetection {
  const override = read('HOG_AGENT')?.trim().toLowerCase();
  if (override !== undefined && FALSE_VALUES.has(override)) {
    return {
      agent: undefined,
      reason: 'HOG_AGENT disables agent detection',
      forced: true,
    };
  }
  if (override !== undefined && TRUE_VALUES.has(override)) {
    return { agent: 'unknown', reason: 'HOG_AGENT is set', forced: true };
  }

  // AI_AGENT is the generic convention: its value names the agent.
  const generic = read('AI_AGENT')?.trim();
  if (generic) {
    return { agent: generic, reason: 'AI_AGENT is set', forced: false };
  }

  for (const [envVar, agent] of AGENT_ENV_MARKERS) {
    if (read(envVar)) {
      return { agent, reason: `${envVar} is set`, forced: false };
    }
  }
  return {
    agent: undefined,
    reason: 'no agent env var is set',
    forced: false,
  };
}
