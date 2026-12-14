/** TuiState: what only the TUI's screens read and write, kept in its store beside the shared session. */

import type { AuthErrorDetail } from '@agent/types';
import type { SettingsConflict } from '@shared/claude-settings';
import type { McpOutcome } from '@shared/run-state';
import type { BlockedKind } from '@utils/terminal-status';
import type { ProjectSelection, WizardSession } from '@programs/types';
import type { HogInstallOutcome, HogInstallPlan } from '@shared/hog-install';

/** The launch choices only the TUI takes. */
export type TuiLaunchChoices = {
  /** `mcp add --features`: the features to preselect. */
  mcpFeatures?: string[];
  /** `--integrate`: integrate PostHog without asking. */
  integrate?: boolean;
};

/** An input on screen that waits for the user's answer, and what it asks. */
export type AnswerWait = { kind: BlockedKind; msg?: string };

export type TuiState = {
  /** `mcp add --features`: the features to preselect. */
  mcpFeatures: string[] | undefined;

  /** The program this invocation runs; null until a host launches the store with one. */
  programLabel: string | null;

  // From detection + screens
  setupConfirmed: boolean;

  // Login overlays
  /** The localhost login URL the auth screen shows while the OAuth flow waits. */
  loginUrl: string | null;
  /** Direct PostHog authorize URL, shown in the manual-paste modal for remote shells. */
  authorizeUrl: string | null;
  /** The input on screen that waits for the user, from `useAwaitsAnswer`. */
  awaitingAnswer: AnswerWait | null;

  // Screen completion
  mcpComplete: boolean;
  mcpOutcome: McpOutcome | null;
  /** Editor-owned login commands still to run (e.g. `claude mcp login posthog`), echoed at exit. */
  mcpLoginCommands: string[];
  /** The editors the MCP step installed into, for the suggested-prompts screen. */
  mcpInstalledClients: string[];
  /** The editors the MCP step failed to change. */
  mcpFailedClients: string[];
  mcpSuggestedPromptsDismissed: boolean;
  /** True once the user has acted on (opened or skipped) the Connect-Slack step. */
  slackStepDismissed: boolean;
  /** Whether the project already has a Slack integration; `null` until detected. */
  slackConnected: boolean | null;
  outroDismissed: boolean;
  emailProviderOfferDone: boolean;
  /** The email setup the user said yes to, echoed at exit because the alternate screen is wiped. */
  emailSetup: { lead: string; command: string; workflowsUrl: string } | null;
  /** True once the person installed hog, skipped it, or nothing here could install it. */
  hogInstallDone: boolean;
  /**
   * The hog install the person started, and its outcome once it ends. The
   * project picker can cover the install screen mid-install, so the install
   * lives here rather than in the screen.
   */
  hogInstall: {
    plan: HogInstallPlan;
    outcome: HogInstallOutcome | null;
  } | null;

  /**
   * Self-driving only: whether to integrate PostHog as part of this run.
   * `null` until decided; `--integrate` pre-sets it to `true`.
   */
  integrate: boolean | null;
  /** Ids of composed run steps that have completed, e.g. self-driving's `integrate-run`. */
  completedRuns: string[];
  /** Self-driving only: the user confirmed the handoff after the integration run. */
  selfDrivingHandoffConfirmed: boolean;
  /** Self-driving only: whether the PostHog GitHub App is connected; `null` until checked. */
  githubConnected: boolean | null;
  /** Self-driving only: the user can't connect GitHub now, so the run is skipped. */
  githubDeclined: boolean;

  // Overlays
  outageDismissed: boolean;
  settingsOverrideKeys: string[] | null;
  settingsConflicts: SettingsConflict[] | null;
  authErrorDetail: AuthErrorDetail | null;
  portConflictProcess: {
    command: string;
    pid: string;
    port: number;
    user: string;
  } | null;
  /** Skill saved for the user's own agent during the handoff. */
  spellbook: { path: string; skillsIncluded: boolean } | null;
  /** How the user left the mint-failure screen; null until then. */
  mintHandoff: 'continue' | 'exit' | null;
  connectOpened: { requestId: string; kinds: string[] } | null;
  /** The project picker's state; null until the run offers several projects. */
  projectSelection: ProjectPickerView | null;
};

/** What the project picker shows: the projects offered, and the person's pick once they confirm. */
export type ProjectPickerView = {
  selection: ProjectSelection;
  /** The project the person confirmed; null until they do. */
  confirmedProjectPath: string | null;
};

/** What a step predicate reads: the shared session and the TUI's own state. A `WizardStore` is one. */
export type TuiView = Readonly<TuiState> & { readonly session: WizardSession };

/** The TUI state a run starts with: the screens' defaults, the launch choices and the program it runs. */
export function initialTuiState(
  choices: TuiLaunchChoices = {},
  programLabel: string | null = null,
): TuiState {
  return {
    mcpFeatures: choices.mcpFeatures,
    programLabel,
    setupConfirmed: false,
    loginUrl: null,
    authorizeUrl: null,
    awaitingAnswer: null,
    mcpComplete: false,
    mcpOutcome: null,
    mcpLoginCommands: [],
    mcpInstalledClients: [],
    mcpFailedClients: [],
    mcpSuggestedPromptsDismissed: false,
    slackStepDismissed: false,
    slackConnected: null,
    outroDismissed: false,
    emailProviderOfferDone: false,
    emailSetup: null,
    hogInstallDone: false,
    hogInstall: null,
    // `--integrate` forces integration (skip the question); otherwise the
    // integration-check screen resolves it from null.
    integrate: choices.integrate === true ? true : null,
    completedRuns: [],
    selfDrivingHandoffConfirmed: false,
    githubConnected: null,
    githubDeclined: false,
    outageDismissed: false,
    settingsOverrideKeys: null,
    settingsConflicts: null,
    authErrorDetail: null,
    portConflictProcess: null,
    spellbook: null,
    mintHandoff: null,
    connectOpened: null,
    projectSelection: null,
  };
}
