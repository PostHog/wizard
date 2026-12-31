/**
 * The agent's run contracts.
 *
 * `runAgent(config, input, options)` takes resolved execution data and an
 * invocation snapshot, reports through `options.onProgress`, asks through
 * `options.interaction`, and returns a `RunResult`. Nothing here names a UI,
 * a store, a session or a program registry: the caller resolves those and
 * hands over plain data.
 */

import type { CloudRegion } from '@utils/types';
import type { Credentials } from '@shared/api';
import type { AuthErrorDetail, OutroData, TaskNotice } from '../../progress';
import type { PromptContext } from '../../agent-prompt';
import type { PackageManagerDetector } from '@utils/package-manager';
import type { ApiProject, ApiUser } from '@shared/api';
import type { Harness, Integration, Sequence } from '@shared/constants';
import type { ErrorCode } from '@shared/errors';
import type { MatchKeys } from '@shared/skill-resolution';
import type { LLMProvider } from '@posthog/warlock';
import type { PostHogToolDenyRule } from '../../posthog-tool-policy';
import type { AgentInteraction, ProgressEmitter } from '../../progress';
import type { EffortLevel } from '../switchboard/models';
import type { ProgramBinding, SwitchboardCtx } from '../switchboard';
import type { TranscriptTail } from './transcript-tail';
import { RunOutcome } from '@shared/run-state';

export type { PromptContext, Credentials };

/**
 * A known `[ABORT] <reason>` case. First matching entry is rendered on
 * the error outro; unmatched aborts use a generic fallback.
 */
export interface AbortCase {
  match: RegExp;
  message: string;
  body: string;
  docsUrl?: string;
  errorCode?: ErrorCode;
}

/**
 * What varies between agent runs: the prompt, the skill, the tools, the copy.
 *
 * Every program provides one of these as `RunConfig.run`. The runner assembles
 * the final prompt from `customPrompt` + `skillId`. Programs extend it with
 * their session-taking completion hooks in `src/programs/program-contract/program-run.ts`;
 * the caller binds those and hands the agent `RunConfig.hooks` instead.
 */
export interface AgentRunDefinition {
  /** Overrides the program's `handoffNotebook` for a run whose skill is known only at dispatch. */
  handoffNotebook?: boolean;
  /** Analytics label (e.g. 'revenue-analytics-setup', 'nextjs') */
  integrationLabel: string;
  /** Skill ID to pre-install. Omit for agent-driven skill discovery. */
  skillId?: string;
  /** When true, a failed pre-install logs and falls back to runtime discovery instead of aborting. */
  optionalSkill?: boolean;
  /** Best-effort skill IDs to pre-install per orchestrator task type; misses fall back to runtime discovery. */
  optionalTaskSkills?: Readonly<Record<string, readonly string[]>>;
  /** Additional program-specific prompt instructions. Appended after the default project prompt. */
  customPrompt?: (ctx: PromptContext) => string;
  prompt?: (ctx: PromptContext) => string; // replaces the assembled project prompt; linear
  structured?: { schema: Record<string, unknown>; timeoutMs: number }; // typed result; linear only, skips post-run hooks, the outro and asks
  readOnly?: boolean; // restrict linear runs to filesystem read/search tools
  collectTranscript?: boolean; // keep a 256K-character transcript tail; linear, Anthropic
  requestRemark?: boolean; // false skips the closing remark; linear, Anthropic
  /** Additional MCP servers (e.g. Svelte MCP) */
  additionalMcpServers?: Record<string, { url: string }>;
  /** Package manager detector. Defaults to detectNodePackageManagers. */
  detectPackageManager?: PackageManagerDetector;
  spinnerMessage: string;
  successMessage: string;
  estimatedDurationMinutes: number;
  reportFile: string;
  docsUrl: string;
  errorMessage?: string;
  /** Known `[ABORT] <reason>` cases this program can render. */
  abortCases?: AbortCase[];
  /**
   * Per-run cap on `wizard_ask` invocations. Defaults to 10. The 4th call
   * always returns a "batch your questions" error regardless of the cap.
   */
  maxQuestions?: number;
  /**
   * Opt this program's `wizard_ask` overlays into rich link rendering:
   * standalone URLs in prompt text become OSC 8 hyperlinks and a lone URL is
   * copied to the clipboard, so a long URL can't be broken by the overlay's
   * line wrapping. Defaults to false — leave off for flows we don't own.
   */
  richLinks?: boolean;
  /**
   * Per-question `wizard_ask` timeout in milliseconds. Defaults to
   * DEFAULT_ASK_TIMEOUT_MS (5 minutes). Raise it for programs whose
   * questions send the user off to do slow work (run a build, create a
   * key in the browser) before they can answer.
   */
  askTimeoutMs?: number;
  /**
   * Emit a `wizard: step` analytics event on each agent task-list transition
   * (in_progress / completed) so this program can build a step-level drop-off
   * funnel — including silent steps that ask the user nothing. The step name is
   * whatever the agent set on the task. Defaults to off, so no other program's
   * analytics change; opt in per program.
   */
  trackStepProgress?: boolean;
  /**
   * Map an agent-authored step label to a stable key, shipped on `wizard: step` as `step_key`.
   * The runner knows nothing about any program's steps, so a program that wants its funnel to
   * survive the agent rewording a task supplies the mapping itself. Omit it and only the label
   * ships, as before.
   */
  resolveStepKey?: (stepName: string | undefined) => string | undefined;
}

/** A task the caller queues itself before the orchestrator's planner runs. */
export interface SeedTaskEntry {
  type: string;
  label?: string;
  inputs?: Record<string, unknown>;
  /** Shown under the task in the task list while it is pending. */
  detail?: string;
  /** Shown before the run starts, letting the user decline the task. */
  notice?: TaskNotice;
}

/**
 * Completion hooks the caller binds for the agent. Each receives the run's
 * resolved credentials, exactly what the linear and orchestrator sequences
 * passed alongside the session before.
 */
export interface RunHooks {
  /** Runs after the agent completes, before the outro (linear only). */
  postRun?: (credentials: Credentials) => Promise<void>;
  /** Custom outro data (linear only). Omit for the default outro. */
  buildOutroData?: (credentials: Credentials) => OutroData | undefined;
  /** Outro bullets for the orchestrated sequence. */
  buildOutroNextSteps?: (
    credentials: Credentials,
    completedSeededTypes: readonly string[],
  ) => { heading: string; items: string[] } | undefined;
  /** Markdown `publish_handoff` appends to the run report. */
  buildReportAppendix?: (credentials: Credentials) => string | undefined;
  /** Receives the drained queue's final outcomes before the cache wipe (orchestrated only). */
  recordTaskOutcomes?: (
    outcomes: import('../sequence/orchestrator/queue').TaskOutcome[],
  ) => void;
}

/** The run-level routing decision. */
export interface ResolvedBinding {
  sequence: Sequence;
  harness: Harness;
  /** Gateway model id. */
  model: string;
  /** Reasoning-effort override. Absent → the model's table default. */
  thinkingLevel?: EffortLevel;
}

/**
 * How the caller routes a run. The agent resolves the launch overrides and the
 * feature flags on top of the program's binding (CLI, then flag, then binding).
 */
export interface AgentRouting {
  /** The program's binding; `DEFAULT_BINDING` when it declares none. */
  binding: ProgramBinding;
  /** `--sequence` and `--model`; dev and test builds only. */
  overrides?: { sequence?: Sequence; model?: string };
  /** Record the decision in analytics tags and the `switchboard resolved` event. Default true. */
  record?: boolean;
  /** A project scan: linear, on the triage model of the harness the routing resolves to. */
  scan?: boolean;
}

/**
 * Execution data for one agent run. The caller decides which program this is,
 * what its binding is and which flags apply; the agent treats every label as
 * opaque.
 */
export type RunConfig = Omit<
  ResolvedRunConfig,
  'binding' | 'switchboard' | 'wizardMetadata'
> & {
  routing: AgentRouting;
  /** Extra gateway trace tags, laid over the ones the agent builds. */
  tags?: Record<string, string>;
};

/** A run's config once its routing is resolved: what the sequences read. */
export interface ResolvedRunConfig {
  /** Program id: gateway spend pin, analytics label, commandments axis. */
  programId: string;
  /** The program mirrors its `publish_handoff` report into a PostHog notebook. */
  handoffNotebook?: boolean;
  /** The run definition. A program's session-taking hooks are the caller's, see `hooks`. */
  run: AgentRunDefinition;
  /** A composed sub-run leaves the terminal outro to its caller. */
  composed: boolean;
  /** Run-level sequence, harness and model, resolved from `routing`. */
  binding: ResolvedBinding;
  /**
   * The inputs the run-level binding was resolved from. The orchestrator
   * re-resolves the harness per task role from these; nothing else reads them.
   */
  switchboard: SwitchboardCtx;
  /** Primary skills origin (context-mill dev or GitHub Releases). */
  skillsBaseUrl: string;
  /** Feature flag key → variant, evaluated before the run. */
  wizardFlags: Record<string, string>;
  /** Flag payloads from the same snapshot. */
  wizardFlagPayloads: Record<string, unknown>;
  /** Gateway trace tags for this run, stamped with sequence and harness. */
  wizardMetadata: Record<string, string>;
  /** Extra tools added on top of BASE_ALLOWED_TOOLS for this run. */
  allowedTools?: readonly string[];
  /** Tools removed from BASE_ALLOWED_TOOLS for this run. */
  disallowedTools?: readonly string[];
  /** When set, the agent may `call` only these PostHog MCP tools. */
  posthogTools?: readonly string[];
  /** PostHog MCP tools the agent may never `call`. Use it when the program has no `posthogTools` list. */
  deniedPosthogTools?: PostHogToolDenyRule;
  refuseTextAsks?: boolean;
  /** PostHog MCP tools that a pi subagent may call through `call_posthog_tool`. Unset: subagents get no PostHog access. */
  subagentPosthogTools?: readonly string[];
  /** The prompt of the subagent that resolves this program's audit checks. Unset: `dispatch_agent` takes no checks. */
  subagentPrompt?: string;
  /** Context-mill flow the orchestrator loads. Defaults to `programId`. */
  agentFlow?: string;
  /** Orchestrator tasks see the account owner from the run's env in their project context. */
  accountOwnerContext?: boolean;
  /** The flow's agent prompts by task type, bundled by the caller; the orchestrator fetches context-mill's otherwise. */
  agentPrompts?: () => Promise<Readonly<Record<string, string>>>;
  /** Task types the program excludes for these flags. The orchestrator adds the CI gates. */
  excludedTaskTypes?: (flags: Record<string, string>) => readonly string[];
  /** Tasks to queue before the orchestrator's planner runs. */
  seedTasks?: () => SeedTaskEntry[];
  /** Detected facts about the project, one line each, read when the orchestrator starts. */
  projectFacts?: () => readonly string[];
  /** The project's traits as skill match keys, read when the orchestrator picks skills. */
  matchKeys?: () => MatchKeys;
  /** The project's traits by name, read when the orchestrator applies each task's `skipWhen`. */
  traitKeys?: () => MatchKeys;
  /** Whether discovery-derived telemetry (e.g. SDK skill resolution) may be sent. Defaults to false. */
  reportDiscoveryTelemetry?: () => boolean;
  /** Completion hooks, bound by the caller. */
  hooks?: RunHooks;
  scanReport?: 'flush' | 'defer'; // defer leaves the scan report to the outer run
}

/** Invocation flags the agent reads. */
export interface RunFlags {
  ci: boolean;
  debug: boolean;
  /** Harness-only: keep the ask bridge in a `ci` run that has an answerer. */
  e2eAsk: boolean;
  localMcp: boolean;
  captureAio: boolean;
  benchmark: boolean;
  yaraReport: boolean;
}

/**
 * The invocation snapshot for one agent run. Taken once by the caller; the
 * agent never refreshes these from a higher layer.
 */
export interface RunInput {
  installDir: string;
  /** Resolved credentials, including the host family and its MCP url. */
  credentials: Credentials;
  /** Project payload resolved at authentication, for prompt context. */
  project: ApiProject | null;
  /** User payload resolved at authentication, for the AI opt-in prompt line. */
  apiUser: ApiUser | null;
  /** The skill this run is for: the run's skill id, else its integration label. */
  skillId?: string;
  /** Detected framework, when the caller has one. */
  integration?: Integration | null;
  /** Docs page for the detected framework, for the orchestrator's preflight message. */
  frameworkDocsUrl?: string;
  flags: RunFlags;
  /** Where PostHog is, as the CLI was told. */
  host: {
    baseUrl?: string;
    region?: CloudRegion;
    /** `--project-id`, for the auth-error classifier. */
    projectId?: number;
    /** `--api-key`, for the auth-error classifier. */
    apiKey?: string;
  };
}

/**
 * The values `prepareRun` resolves from `RunConfig` + `RunInput` and hands to
 * both sequences: the gateway mint and the scan-triage classifier built on it.
 */
export interface BootstrapResult {
  skillsBaseUrl: string;
  /** Resolved credentials (incl. the host family and its MCP url). */
  credentials: Credentials;
  /** Program this run is, and the node its gateway spend pins to. */
  programId: string;
  /** Whether `publish_handoff` mirrors the report into a PostHog notebook. */
  handoffNotebook?: boolean;
  /** Program text `publish_handoff` appends to the run report, read at publish time. */
  handoffAppendix?: () => string | undefined;
  wizardFlags: Record<string, string>;
  /** Flag payloads from the same snapshot (e.g. the self-driving pi `{model, effort?, harness?, sequence?}`). */
  wizardFlagPayloads: Record<string, unknown>;
  wizardMetadata: Record<string, string>;
  /** Full project payload, for project-level prompt context (opt-ins). */
  project: ApiProject | null;
  /** Scan-triage classifier on this run's harness. Undefined → skill scans fail closed. */
  triageProvider: LLMProvider | undefined;
  /** The run's match keys, read when a tool installs a skill completed from the framework's pack. */
  matchKeys: () => MatchKeys;
}

/**
 * A decided failure. The same fields `wizardAbort` takes, so a host passes it
 * through untouched to end the process with its code and message.
 */
export interface AgentFailure {
  message: string;
  /** Structured error data for the outro; built from `message` when absent. */
  outroData?: OutroData;
  error?: Error;
  exitCode?: number;
  code: ErrorCode;
  detail?: Record<string, unknown>;
  authErrorDetail?: AuthErrorDetail;
}

export { RunOutcome };

/** Totals of every `usage` event the run emitted. */
export interface TokenUsageTotals {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

/** What the agent reported, accumulated independently of any observer. */
export interface RunSnapshot {
  tasks: import('../../progress').TaskSnapshot[];
  statusMessages: string[];
  stage?: string;
  usage: TokenUsageTotals;
  finalCostUsd?: number;
  dashboardUrl?: string;
  notebookUrl?: string;
  /** The handoff document the agent published, when it did. */
  handoffText?: string;
  transcriptTail?: string; // set when the run definition asks for collectTranscript
}

/** A sequence decides an outcome; the dispatcher owns its snapshot. */
export type SequenceResult =
  | {
      outcome: RunOutcome.Success;
      structuredOutput?: unknown;
      outro?: OutroData;
      failure?: never;
    }
  | {
      outcome: RunOutcome.Aborted | RunOutcome.Failed;
      failure: AgentFailure;
      outro?: never;
    };

/** Every non-success result carries a failure; crashes preserve the original error. */
export type RunResult = (
  | SequenceResult
  | {
      outcome: RunOutcome.Crashed;
      failure: AgentFailure & { error: Error };
      outro?: never;
    }
) & {
  /** The skill this run installed or was for. */
  skillId?: string;
  snapshot: RunSnapshot;
};

export interface RunAgentOptions {
  /** Receives every progress event in emission order. Never awaited. */
  onProgress?: (event: import('../../progress').AgentProgress) => unknown;
  /** Answers the agent's questions. Absent → no ask bridge, notices declined. */
  interaction?: AgentInteraction;
  signal?: AbortSignal;
}

/** What a sequence receives: the contracts plus the prepared run. */
export interface SequenceContext {
  config: ResolvedRunConfig;
  input: RunInput;
  boot: BootstrapResult;
  emit: ProgressEmitter;
  interaction: AgentInteraction | undefined;
  signal?: AbortSignal;
  /** Present when the run definition sets `collectTranscript`. */
  transcript?: TranscriptTail;
}
