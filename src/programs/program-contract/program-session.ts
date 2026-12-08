/**
 * ProgramSession: what a program reads about the run it is part of. The shared
 * `WizardSession` extends it with the launch values and run state.
 */

import type { Harness, Integration } from '@shared/constants';
import type { ApiUser, Credentials } from '@shared/api';
import type { DiscoveredFeature } from '@shared/discovered-feature';
import type { DiscoveryConsent } from '@shared/run-state';
import type { FrameworkConfig } from './framework-config';
import type { OutroData } from '@agent/types';
import type { Project } from './project-traits';

export interface ProgramSession {
  /**
   * Harness-only escape hatch: keep the `wizard_ask` bridge wired in a `ci`
   * session so an e2e run can answer the agent's questions.
   *
   * Only the e2e TUI host sets it, from the `E2E_ASK` env var. There is no CLI
   * flag, `bin.ts` never populates it, and nothing in a published build reads
   * the env var — so a normal `--ci` run is unchanged. See `shouldDisableAsk`.
   *
   * Guarding `E2E_ASK` is not enough on its own: the CI runner spreads the
   * whole `POSTHOG_WIZARD_*` bag into `buildSession`, which would let
   * `POSTHOG_WIZARD_e2e_ask=true` set this field. `readEnvironment` drops it —
   * see `NEVER_FROM_ENV`, and keep that list in step with this comment.
   */
  e2eAsk: boolean;
  outroData: OutroData | null;
  // From CLI args
  debug: boolean;
  installDir: string;
  ci: boolean;
  apiKey?: string;
  benchmark: boolean;
  yaraReport: boolean;
  /**
   * `--local-posthog` folds into `baseUrl`, and `--local-context-mill` is read
   * from `getLocalDev()` — neither belongs here. This one stays because
   * `mcp add|remove|tutorial --local` populate it from their own flag.
   */
  localMcp: boolean;
  /**
   * Explicit PostHog base URL (`--base-url`). When set, it pins every PostHog
   * origin — API host, cloud/app URL, OAuth server — and the region is ignored.
   * The runtime equivalent of the dev-build localhost routing; lets the shipped
   * wizard target a local/self-hosted stack. Threaded into the URL helpers in
   * `@utils/urls`. Empty/unset → region-based resolution.
   */
  baseUrl?: string;
  /** `--harness` override, read by `resolveHarness`. Wins over the runner flag. */
  harness?: Harness;
  projectId?: number;
  /**
   * Gates reporting only; local detection runs either way. Reporting treats
   * 'undecided' as 'declined', so a path that reports before the user was
   * asked sends nothing rather than everything.
   */
  discoveryConsent: DiscoveryConsent;
  /**
   * `--no-telemetry`, `POSTHOG_WIZARD_NO_TELEMETRY`, `DO_NOT_TRACK` or the
   * launcher's opt-out: no run state, discovery report, analytics event or
   * exception leaves the machine, whatever the consent. Feature flags still
   * evaluate.
   */
  noTelemetry: boolean;
  /** Guards against reporting twice; consent resolves from two paths. */
  warehouseSourcesReported: boolean;
  /** The discovery report the user agreed to share. Set once per run; the task stream sends it. */
  discoveryReport: DiscoveryReport | null;
  integration: Integration | null;
  frameworkContext: Record<string, unknown>;
  typescript: boolean;

  /** Human-readable label for the detected framework variant (e.g., "Django with Wagtail CMS") */
  detectedFrameworkLabel: string | null;

  /** The projects discovery found, with paths relative to the workspace root. Empty until discovery runs. */
  projects: readonly Project[];
  /** The project the run started in, as a path from the workspace root. `.` with no workspace. */
  runProject: string;

  /** PostHog found in the project's dependencies. A signal, not a verified install. */
  posthogSdkDetected: boolean;

  /** Paths the MCP scan suggests as servers, relative to `installDir`. Empty when it finds none. */
  mcpServerCandidates: readonly string[];

  // From OAuth
  credentials: Credentials | null;

  /**
   * Full user payload from `/api/users/@me/` — identifiers, profile,
   * current team + organization, preferences, etc. Null until OAuth /
   * CI-key auth populates it. Schema lives in `src/shared/api.ts` and
   * passes through unknown upstream fields so downstream features can
   * read account context (plan, org name, email, etc.) without
   * re-fetching.
   */
  apiUser: ApiUser | null;

  // Feature discovery
  discoveredFeatures: DiscoveredFeature[];
  dashboardUrl: string | null;
  notebookUrl: string | null;
  skillId: string | null;

  // Resolved framework config (set after integration is known)
  frameworkConfig: FrameworkConfig | null;
}

/**
 * The discovery the user agreed to share, without its session. The stream
 * adds its own `session_id`, so the report joins the session it came from.
 */
export type DiscoveryReport = {
  program: string;
  wizard_version: string;
  workspace_fingerprint: string;
  scanned_at: string;
  /**
   * False when discovery could not see the whole project. PostHog then records
   * the tools it saw but marks none removed.
   */
  complete: boolean;
  tools: {
    kind: string;
    signals: { source: string; name: string; file: string | null }[];
    /** The project the tool sits in, as a path from the workspace root. PostHog calls a project an app. */
    app?: string;
  }[];
  /** The repo's projects and the pick, built once the project is picked. */
  discovery?: DiscoveryData;
};

/** One project of the discovery data: its settled traits, what each source said, and where they disagree. */
export type DiscoveryProjectData = {
  /** From the workspace root; `.` is that root. */
  path: string;
  traits: Record<string, unknown>;
  sources: Record<
    string,
    { source: string; value: unknown; confidence?: number }[]
  >;
  unsettled: string[];
};

/** One project of a selection, as PostHog reads it. */
export type ProjectOptionData = {
  path: string;
  framework: string | null;
  framework_name: string | null;
  eligible: boolean;
  /** Kebab-case; null when eligible. */
  exclusion_reason: string | null;
  is_main_app: boolean;
};

/** One project of a discovery result: the option PostHog reads, and whether a person can still pick it. */
export type DiscoveryResultProject = ProjectOptionData & {
  /** Not eligible, yet a run can end here: the run started in it, or its reason rests on a guess. */
  pickable: boolean;
  /** The words for `exclusion_reason`; null when eligible. */
  exclusion_label: string | null;
  /** The run started here. */
  is_run_app: boolean;
};

/** What a run knows once its project selection is built, as `--discovery-only` prints it. PostHog calls a project an app, so the keys say app. */
export type DiscoveryResult = {
  program_id: string;
  wizard_version: string;
  /** The project the run started in, as a path from the workspace root. */
  run_app: string;
  repo_type: 'monorepo' | 'single';
  workspace_tool: string | null;
  /** The walk hit no cap and framework detection reached every project. */
  complete: boolean;
  /** The true total, which may exceed `selection.apps.length`. */
  app_count: number;
  /** The model source that ranked the projects, or null when none did. */
  ranked_by: 'decisions' | null;
  /** Null for a program that picks no project. */
  selection: {
    apps: DiscoveryResultProject[];
    /** The project a run works in when nobody picks. */
    default_app: string;
    /** Whether there is a choice to put to a person. */
    has_choice: boolean;
  } | null;
  /** Why a run with nobody to pick would find nothing to set up; null when it has a project. */
  nothing_to_set_up: { reason: string; message: string } | null;
};

/** What discovery found and what was picked: a part of the discovery report. PostHog calls a project an app, so the keys say app. */
export type DiscoveryData = {
  repo_type: 'monorepo' | 'single';
  workspace_tool: string | null;
  /** The walk hit no cap and framework detection reached every project. */
  complete: boolean;
  /** The true total, which may exceed `apps.length`. */
  app_count: number;
  apps: DiscoveryProjectData[];
  /** Null for a program that picks no project. */
  selection: {
    program_id: string;
    apps: ProjectOptionData[];
    default_app: string;
    selected_app: string;
    picked_by: 'person' | 'caller' | 'default';
  } | null;
};
