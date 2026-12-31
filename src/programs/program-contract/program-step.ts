import type { ProgramSession } from './program-session';
import type { DiscoveredFeature } from '@shared/discovered-feature';
import type {
  PostHogToolDenyRule,
  ProgramBinding,
  TaskNotice,
} from '@agent/types';
import type { ProgramRun } from './program-run';
import type { Integration } from '@shared/constants';
import type { FrameworkConfig } from './framework-config';
import type { CiRunnerContext, RunnerContext } from './runner-context';
import type { Project, Traits } from './project-traits';
import type { NothingToSetUpHelp } from './program-abort';

/** A question a program may ask the Decisions service; the catalog in `@services/detection/decisions` has exactly these keys. */
export type DecisionQuestionKey =
  | 'framework'
  | 'is_monorepo'
  | 'product_category'
  | 'web_frontend'
  | 'server_runtime'
  | 'primary_user_flow'
  | 'user_login'
  | 'calls_llm_api'
  | 'structured_logging'
  | 'otel_exporter'
  | 'observability_stack'
  | 'ships_minified_js'
  | 'build_tool'
  | 'deploy_platform'
  | 'owns_database'
  | 'runs_data_warehouse'
  | 'billing_code'
  | 'is_mcp_server';
// Type-only: the catalog stays out of production bundles.

/**
 * Context passed to onReady callbacks — fires after the host has assigned
 * the real session, so reading `session.installDir` returns the target
 * project. Use for async pre-program work like prerequisite detection.
 */
export interface ProgramReadyContext {
  readonly session: ProgramSession;
  readonly setFrameworkContext: (key: string, value: unknown) => void;

  // Detection-specific methods — used by core-integration's detect step
  readonly setFrameworkConfig: (
    integration: Integration,
    config: FrameworkConfig,
  ) => void;
  readonly setDetectedFramework: (label: string) => void;
  readonly setSkillId: (skillId: string | null) => void;
  readonly setUnsupportedVersion: (info: {
    current: string;
    minimum: string;
    docsUrl: string;
  }) => void;
  readonly addDiscoveredFeature: (feature: DiscoveredFeature) => void;
  readonly setDetectionComplete: () => void;
  readonly setPosthogSdkDetected: (detected: boolean) => void;
  readonly setMcpServerCandidates: (candidates: readonly string[]) => void;
  /** The projects discovery found, and the one the run started in. */
  readonly setProjects: (
    projects: readonly Project[],
    runProject: string,
  ) => void;
}

/**
 * A run in a program's flow that needs more than the program's own agent run:
 * a composed sub-run of another program, or prep before the run. Keyed in
 * `ProgramConfig.runSteps` by the flow step id. Every run works in the
 * project the project selection picked.
 */
export interface ProgramRunStep {
  /**
   * Run this program's agent instead of the host's, composed: the host keeps
   * its outro and analytics.
   */
  runProgramId?: ProgramId;
  /**
   * Prepare the run's own derived session once the host confirms its step, e.g.
   * gather framework context for the picked project. Writes don't leak into
   * later runs; log lines arrive as the program's progress.
   */
  onRunPrep?: (
    session: ProgramSession,
    log: RunnerContext['log'],
  ) => Promise<void>;
}

/** Why a program leaves a project out of its project selection. */
export type ProjectExclusion = {
  /** Kebab-case, for events, the run's row and the report: `has-posthog`, `needs-stripe`. */
  reason: string;
  /** The words a person reads beside the project. */
  label: string;
  /** The program cannot run in such a project, so a run that started in one does not stay there. */
  blocking?: boolean;
  /** The reason rests on a guess, such as a folder name or a scan that can miss, so the project stays a choice. */
  guess?: boolean;
  /** The framework that was found, for a platform the program does not support. */
  detected?: string;
  /** What a person reads when this is why the run found nothing to set up. */
  help?: NothingToSetUpHelp;
};

/** An eligible project as a program's default rule sees it. */
export type ProjectCandidate = {
  /** The project's path from the workspace root; `.` is that root. */
  path: string;
  traits: Traits;
};

/**
 * Declares a program's place in the wizard CLI surface.
 *
 * Mirrors the `cli:` block in context-mill skill configs so wizard-native
 * programs and skill-backed programs share one vocabulary. Field names
 * match `ProgramConfig.command` / `parentCommand` above, so contributors
 * only learn one set of words.
 *
 *   - `role: 'command'`  — appears as a normal wizard command.
 *   - `role: 'skill'`    — reachable only via `wizard skill <id>`.
 *   - `role: 'internal'` — hidden everywhere, only reachable via the
 *                          `--skill=<id>` dev escape hatch.
 *
 * Mapping table — declaration on the left, registered command on the right:
 *
 *   { role: 'command',                            →  wizard revenue-analytics
 *     command: 'revenue-analytics' }
 *
 *   { role: 'command',                            →  wizard audit feature-flags
 *     parentCommand: 'audit',
 *     command: 'feature-flags' }
 *
 *   { role: 'skill' }                             →  wizard skill <id>
 *
 * `cli` only configures the command shape — the verbs the user types.
 * Flags and positional args (e.g. `--since=30d`) are configured on
 * `cliOptions`, not here.
 *
 * Naming rule: commands use the full PostHog product name with hyphens
 * (`revenue-analytics`, `feature-flags`, `session-replay`), not
 * abbreviations like `revenue` or `flags`.
 */
export interface ProgramCliSurface {
  /** Where the program appears in the wizard CLI surface. */
  role: 'command' | 'skill' | 'internal';
  /**
   * The user-typed word that registers this program (e.g. `'feature-flags'`
   * in `wizard audit feature-flags`, or `'revenue-analytics'` in
   * `wizard revenue-analytics`). Required when `role` is `'command'`.
   */
  command?: string;
  /**
   * The command this program nests under (e.g. `'audit'` for
   * `wizard audit feature-flags`). Omit for flat / standalone commands.
   */
  parentCommand?: string;
}

/** A model source that ranks a program's projects. */
export type RankSource = 'decisions';

/** A program's `id`. */
export type ProgramId = string;

/** A product whose lowest supported PostHog SDK version the wizard checks before a run. */
export type SdkFeature =
  | 'errorTracking'
  | 'releaseLinking'
  | 'mcpAnalytics'
  | 'aiObservability';

/**
 * Uniform configuration for a wizard program.
 *
 * Each program directory exports one of these. The system uses it
 * for CLI registration, sequence/step wiring, and skill bootstrap.
 */
export interface ProgramConfig {
  /** CLI command name (e.g. 'revenue-analytics'). Omit for the default program. */
  command?: string;
  /**
   * Parent CLI command to nest this program under. When set, the program is
   * registered as `<parentCommand> <command>` instead of as a top-level
   * command. The parent must itself be a registered subcommand program. Omit
   * for top-level programs.
   */
  parentCommand?: string;
  /** CLI description shown in --help */
  description: string;
  /** Unique program id — matches the Program enum value */
  id: string;
  /** Sequence, harness and model the agent runs with. Omit for `DEFAULT_BINDING`. */
  binding?: ProgramBinding;
  /**
   * Content-mill flow the orchestrator loads its agent prompts + step-skills
   * from (`agents/<flow>/` and `skills/<flow>/`). Defaults to `id`; set it when
   * the content-mill flow name diverges from the program id.
   */
  agentFlow?: string;
  /** This program's agent prompts by task type, from its `agent/` folder; loaded on first use. */
  agentPrompts?: () => Promise<Readonly<Record<string, string>>>;
  /**
   * Whether `publish_handoff` mirrors the run report into a PostHog notebook.
   * Set only where the context-mill prompts expect it; every other program
   * leaves the report in the wizard session alone.
   */
  handoffNotebook?: boolean;
  /** Orchestrator tasks see the account owner from `POSTHOG_ACCOUNT_OWNER_NAME`/`_EMAIL` in their project context. */
  accountOwnerContext?: boolean;
  /**
   * Context-mill skill ID this program installs and runs. When present,
   * the host seeds `session.skillId` with this value before the TUI renders
   * so intro screens can resolve skill metadata without waiting for the
   * agent run.
   */
  skillId?: string;
  /**
   * Detection before the program starts: scan the install dir and record what
   * the intro screen and the run need. The TUI awaits it once, after the real
   * session is assigned, and runProgram runs it through detectProgram when its
   * store has no detection yet.
   */
  onReady?: (ctx: ProgramReadyContext) => void | Promise<void>;
  /**
   * Questions this program asks the Decisions judgment service, by catalog key
   * (`@services/detection/decisions/questions`). The run asks those of this
   * program and every program it `requires`, once, after login, when
   * `rankWith` names `decisions`.
   */
  decisions?: readonly DecisionQuestionKey[];
  /**
   * The projects this program applies to, as a predicate over one project's
   * settled traits. A program with one works in one picked project. A program
   * without one works in the project the run started in.
   */
  appliesTo?: (traits: Traits) => boolean;
  /**
   * Why a project `appliesTo` leaves out is excluded. With no answer the
   * shared reasons apply: library, tooling, or not set up by this command.
   */
  exclusion?: (traits: Traits) => ProjectExclusion | undefined;
  /**
   * The project that starts selected, among the eligible ones, when the run
   * did not start in one of them. With no answer the shared default applies:
   * the main app a source named, else the only eligible project.
   */
  defaultProject?: (
    eligible: readonly ProjectCandidate[],
  ) => string | undefined;
  /**
   * The model sources that rank this program's projects, beside static
   * detection: Decisions, or none. Decisions marks the main app, names apps
   * static detection missed and answers the program's `decisions` questions.
   */
  rankWith?: readonly RankSource[];
  /** Runs in the flow other than the program's own agent run, keyed by flow step id. */
  runSteps?: Record<string, ProgramRunStep>;
  /**
   * Whether the run checks PostHog's readiness first. Defaults to `true`; the
   * TUI shows the health-check screen for these programs.
   */
  healthCheck?: boolean;
  /** Agent run config. Static object or async function for dynamic config. */
  run?:
    | ProgramRun
    | ((session: ProgramSession, runner: RunnerContext) => Promise<ProgramRun>);
  /**
   * CI-mode pre-run strategy. When set, detectProgram awaits this in place of
   * `onReady` for a ci:true session, before runProgram starts the agent. Use
   * for headless prerequisite work (e.g. framework detection) that the TUI
   * performs via step onReady callbacks.
   */
  ciPreRun?: (
    session: ProgramSession,
    runner: CiRunnerContext,
  ) => Promise<void>;
  /**
   * Tasks the orchestrator queues itself, before the planner runs, from what
   * the wizard detected. Their types are marked `runnerSeeded: true` in the
   * agent prompt, so the planner never sees them: whether such a task runs is
   * decided here, in code, not by a model that could invent it or forget it.
   * Return an empty list to queue none.
   */
  seedTasks?: (session: ProgramSession) => Array<{
    type: string;
    label?: string;
    inputs?: Record<string, unknown>;
    detail?: string; // shown under the task in the task list while it is pending
    /**
     * Shown before the run starts, letting the user decline the task. The
     * program owns the words — the runner and the modal only carry them. A
     * task without one is queued silently.
     */
    notice?: TaskNotice;
  }>;
  /**
   * Task types this run excludes, decided from the run's wizard flags and the
   * session. An excluded type does not exist for the run: the planner cannot
   * enqueue it and no agent boots for it. The program owns the mapping; the
   * runner only applies it.
   */
  excludedTaskTypes?: (
    flags: Record<string, string>,
    session: ProgramSession,
  ) => readonly string[];
  /**
   * Facts the program states itself, one line each, added to every orchestrator
   * prompt beside the Decisions facts. Same arguments as `excludedTaskTypes`, so
   * a program states a fact only for a task type it keeps.
   */
  detectedFacts?: (
    flags: Record<string, string>,
    session: ProgramSession,
  ) => readonly string[];
  /** Prerequisites: other program ids that must have run first */
  requires?: string[];
  /**
   * Path (relative to installDir) of the report file the program writes.
   * Mirrors `run.reportFile` but lifted to the top level so UI screens can
   * read it synchronously without resolving a deferred `run` function.
   */
  reportFile?: string;
  /**
   * Documentation URL for manual setup fallback. Mirrors `run.docsUrl` at the
   * top level so error screens, headless aborts, and spellbooks can read it
   * synchronously when `run` is a function.
   */
  docsUrl?: string;
  /**
   * Agent-authored event-plan artifact to mirror into the wizard session.
   * Relative to `session.installDir`. Programs that do not produce an event
   * plan leave this unset, so generic runner machinery does not inspect a
   * stale or unrelated `.posthog-events.json` file.
   */
  eventPlanFile?: string;
  /** Audit ledger to mirror into the session and delete at run end, relative to `installDir`. */
  auditLedgerFile?: string;
  /**
   * Channel the task stream publishes this run under, when it differs from the
   * program id. A family leaf runs on the generic skill program, so without
   * this every `wizard audit <leaf>` would report as `agent-skill`.
   */
  streamWorkflowId?: string;
  /**
   * Subcommand-specific CLI options. Spread into yargs `.options(...)` when the
   * program's subcommand is registered. Program-specific knowledge stays in
   * the program config, not in the CLI. Typed as `unknown` to avoid pulling a
   * yargs dependency into this module.
   */
  cliOptions?: Record<string, unknown>;
  /**
   * Translate parsed CLI argv into extra options the runner consumes. Runs
   * after yargs validation, before runWizard/runWizardCI. Use this when a flag
   * needs to derive another field (e.g. `--product=statsig` → `skillId:
   * 'migrate-statsig'`).
   */
  mapCliOptions?: (argv: Record<string, unknown>) => Record<string, unknown>;
  /**
   * Extra tool names added on top of BASE_ALLOWED_TOOLS for this program's
   * agent run. Use for tools that only this program needs.
   */
  allowedTools?: readonly string[];
  /**
   * Tool names removed from BASE_ALLOWED_TOOLS for this program's agent
   * run. Use to forbid a base tool — e.g. `['Agent']` to block subagent
   * dispatch in a program whose steps are explicitly single-agent.
   */
  disallowedTools?: readonly string[];
  /** When set, the agent may `call` only these PostHog MCP tools. */
  posthogTools?: readonly string[];
  /** PostHog MCP tools the agent may never `call`. Use it when the program has no `posthogTools` list. */
  deniedPosthogTools?: PostHogToolDenyRule;
  refuseTextAsks?: boolean;
  /** More PostHog MCP tools the agent may `call` for the optional steps that the user chose. They extend `posthogTools`. */
  optionalPosthogTools?: (session: ProgramSession) => readonly string[];
  /** PostHog MCP tools that a pi subagent may call through `call_posthog_tool`. Unset: subagents get no PostHog access. */
  subagentPosthogTools?: (session: ProgramSession) => readonly string[];
  /** The prompt of the subagent that resolves this program's audit checks, a file in its `subagents/`. */
  subagentPrompt?: string;
  /**
   * Declares this program's place in the wizard CLI surface. See
   * `ProgramCliSurface` for semantics.
   */
  cli?: ProgramCliSurface;
  /**
   * OAuth scopes this program's login asks for on top of the base set. They
   * only widen it: the resolver in `program-registry.ts` merges them after the
   * base scopes. Every scope must stay within the wizard OAuth app's ceiling
   * (README, "OAuth app scope ceiling").
   */
  oauthScopeAdditions?: readonly string[];
  /** Scopes that only a step the user chose before login needs. A run without that step never asks for them. */
  optionalScopeAdditions?: (session: ProgramSession) => readonly string[];
  /**
   * A feature flag that must be `'true'` for the run to start. The runner
   * reads it after login, so it evaluates for the real user. When it is off,
   * the run fails with `unavailableMessage` before any agent starts.
   */
  rolloutGate?: { flagKey: string; unavailableMessage: string };
  /** The product this program sets up. The run fails before any agent starts when the project's PostHog SDK is below its minimum. */
  sdkFeature?: SdkFeature;
  /** The run creates no event definitions, so login doesn't require `event_definition:write`. */
  completionScopeOptional?: boolean;
}
