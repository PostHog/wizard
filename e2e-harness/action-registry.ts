/**
 * Screen → action registry for the CI driver.
 *
 * Maps every screen/overlay to the set of *commit* actions a user could
 * perform on it — and, for each, the single WizardStore setter/resolver that
 * commit goes through. This is the actuation half of the driver: instead of
 * injecting keystrokes, a harness names an action and the driver invokes the
 * same store method the Ink screen's keyboard handler would.
 *
 * Discipline mirrors screen-registry.tsx: one entry per screen, kept exhaustive
 * by a test over every screen the TUI mounts. No product knowledge leaks in —
 * actions speak only in store setters and generic params.
 */

import {
  AiObservabilityScreenId,
  AuditScreenId,
  ErrorTrackingScreenId,
  FeatureFlagsScreenId,
  McpAnalyticsScreenId,
  McpScreenId,
  MetricsScreenId,
  MigrationScreenId,
  Overlay,
  PostHogIntegrationScreenId,
  PosthogDoctorScreenId,
  RevenueAnalyticsScreenId,
  ScreenId,
  SelfDrivingScreenId,
  SkillScreenId,
  SourceMapsScreenId,
  WarehouseDestinationScreenId,
  WarehouseSourceScreenId,
  type WizardStore,
} from '@tui';
import { McpOutcome } from '@shared/run-state';
import { OutroKind } from '@shared/outro';
import type { AskAnswers } from '@agent/types';
import {
  CATALOG_HINTS_CHOICE_KEY,
  getCatalogHints,
} from '@programs/warehouse-source';
import { CHOSEN_WAREHOUSE_DESTINATION_KEY } from '@programs/warehouse-destination';
import {
  GITHUB_REQUIRED_BODY,
  GITHUB_REQUIRED_MESSAGE,
} from '@programs/self-driving';

/** One commit action legal on a given screen. */
export interface DriverAction {
  /** Stable action id named in perform_action. */
  id: string;
  /** One-line description of what committing this does. */
  description: string;
  /**
   * Parameter name → human/type hint. Absent = no params. The driver
   * validates presence of required params before applying.
   */
  params?: Record<string, string>;
  /** Apply the commit by calling exactly one store setter/resolver. */
  apply: (store: WizardStore, params: Record<string, unknown>) => void;
}

/** Thrown when perform_action references a missing required param. */
export class MissingParamError extends Error {
  constructor(action: string, param: string) {
    super(`Action "${action}" requires param "${param}".`);
    this.name = 'MissingParamError';
  }
}

function requireString(
  action: string,
  params: Record<string, unknown>,
  key: string,
): string {
  const v = params[key];
  if (typeof v !== 'string' || v.length === 0) {
    throw new MissingParamError(action, key);
  }
  return v;
}

/** Act when detection is done, as a screen does that shows Continue only then. */
function onceDetected(store: WizardStore, act: () => void): void {
  if (store.session.detectionComplete) return act();
  const unsubscribe = store.subscribe(() => {
    if (!store.session.detectionComplete) return;
    unsubscribe();
    act();
  });
}

/**
 * Screens the driver does not commit an action on, listed explicitly so the
 * exhaustiveness test can tell "intentionally empty" from "forgotten". Two
 * kinds:
 *   - the runner or agent advances them: auth (runner sets credentials), run
 *     (agent sets runPhase), ai-opt-in (org approval / ci auto-consent), exit,
 *     and the no-dismiss terminal overlays.
 *   - screens of programs the integration e2e profile never enters (doctor).
 */
export const NO_ACTION_SCREENS: ReadonlySet<string> = new Set<string>([
  ScreenId.Auth,
  ScreenId.Run,
  ScreenId.AiOptIn,
  ScreenId.Exit,
  // The agent advances the audit run, the same way it advances `run`.
  AuditScreenId.Run,
  PosthogDoctorScreenId.Report,
  SelfDrivingScreenId.IntegrationCheck,
  SelfDrivingScreenId.Handoff,
  Overlay.ManagedSettings,
  Overlay.AuthError,
  Overlay.SessionTimeout,
]);

/**
 * Intro-style screens whose only action is "confirm and continue", committing
 * the same `setupConfirmed` flag the IntroScreen sets. Several programs reuse
 * this shape, so they share one action via this helper.
 */
const confirmSetupAction: DriverAction = {
  id: 'confirm_setup',
  description: 'Confirm the intro and continue (sets setupConfirmed).',
  apply: (store) => store.completeSetup(),
};

export const ACTION_REGISTRY: Partial<Record<string, DriverAction[]>> = {
  // ── Program intros — confirm & continue ───────────────────────────────
  [PostHogIntegrationScreenId.Intro]: [confirmSetupAction],
  [RevenueAnalyticsScreenId.Intro]: [confirmSetupAction],
  [SourceMapsScreenId.Intro]: [confirmSetupAction],
  [MigrationScreenId.Intro]: [confirmSetupAction],
  [SkillScreenId.Intro]: [confirmSetupAction],
  [AiObservabilityScreenId.Intro]: [confirmSetupAction],
  [MetricsScreenId.Intro]: [confirmSetupAction],
  [McpAnalyticsScreenId.Intro]: [confirmSetupAction],
  [ErrorTrackingScreenId.Intro]: [confirmSetupAction],
  [FeatureFlagsScreenId.Intro]: [confirmSetupAction],
  [AuditScreenId.Intro]: [confirmSetupAction],
  [PosthogDoctorScreenId.Intro]: [confirmSetupAction],
  [WarehouseSourceScreenId.Intro]: [
    {
      ...confirmSetupAction,
      apply: (store) => onceDetected(store, () => store.completeSetup()),
    },
    {
      id: 'describe_tables',
      description:
        'Answer yes to the question about table descriptions, which lets the agent write to the data catalog, and continue.',
      apply: (store) =>
        onceDetected(store, () => {
          if (getCatalogHints(store.session)?.offered)
            store.setFrameworkContext(CATALOG_HINTS_CHOICE_KEY, 'describe');
          store.completeSetup();
        }),
    },
  ],
  [SelfDrivingScreenId.Intro]: [confirmSetupAction],
  [WarehouseDestinationScreenId.Intro]: [
    {
      id: 'choose_warehouse',
      description:
        'Pick the warehouse to export to and continue, as the intro picker would.',
      params: {
        destination:
          'destination type: BigQuery, Snowflake, Redshift, Databricks, Postgres, S3 or AzureBlob',
      },
      apply: (store, params) => {
        store.setFrameworkContext(
          CHOSEN_WAREHOUSE_DESTINATION_KEY,
          requireString('choose_warehouse', params, 'destination'),
        );
        store.completeSetup();
      },
    },
  ],

  // ── Self-driving integration check ────────────────────────────────────
  [SelfDrivingScreenId.IntegrationCheck]: [
    {
      id: 'set_integrate',
      description:
        'Answer the self-driving integration check. integrate=true sets up ' +
        'the PostHog SDK first; false goes straight to Self-driving.',
      params: { integrate: 'boolean (default false)' },
      apply: (store, params) => store.setIntegrate(params.integrate === true),
    },
  ],

  // ── Self-driving handoff (after the integration run) ───────────────────
  [SelfDrivingScreenId.Handoff]: [
    {
      id: 'confirm_self_driving_handoff',
      description:
        'Acknowledge the post-integration handoff and start the Self-driving run.',
      apply: (store) => store.confirmSelfDrivingHandoff(),
    },
  ],

  // ── Source-maps outro ──────────────────────────────────────────────────
  [SourceMapsScreenId.Outro]: [
    {
      id: 'dismiss_outro',
      description: 'Dismiss the source-maps outro (sets outroDismissed).',
      apply: (store) => store.setOutroDismissed(),
    },
  ],

  // ── Health check — dismiss a blocking outage ──────────────────────────
  [ScreenId.HealthCheck]: [
    {
      id: 'dismiss_outage',
      description: 'Dismiss the blocking outage screen and continue.',
      apply: (store) => store.dismissOutage(),
    },
  ],

  // ── Project pick ──────────────────────────────────────────────────────
  [ScreenId.ProjectPicker]: [
    {
      id: 'pick_project',
      description:
        'Pick the project the run works in, by its path from the workspace root. ' +
        'Read read_state for the offered projects.',
      params: { project: 'project path, such as apps/web' },
      apply: (store, params) => {
        const project = requireString('pick_project', params, 'project');
        const picker = store.projectSelection;
        if (!picker) {
          throw new Error('pick_project: the project picker is not open');
        }
        if (
          !picker.selection.projects.some(
            (p) => p.eligible && p.path === project,
          )
        ) {
          throw new Error(`pick_project: "${project}" is not eligible`);
        }
        store.confirmProjectPick(project);
      },
    },
  ],

  // ── Framework disambiguation ──────────────────────────────────────────
  [ScreenId.Setup]: [
    {
      id: 'choose',
      description:
        'Answer one setup question by committing a framework-context value. ' +
        'Read read_state.setupQuestions for the key and allowed values.',
      params: { key: 'setup question key', value: 'chosen option value' },
      apply: (store, params) => {
        const key = requireString('choose', params, 'key');
        const value = requireString('choose', params, 'value');
        store.setFrameworkContext(key, value);
      },
    },
  ],

  // ── Outro ─────────────────────────────────────────────────────────────
  [ScreenId.Outro]: [
    {
      id: 'dismiss_outro',
      description: 'Dismiss the outro and advance to the MCP step.',
      apply: (store) => store.setOutroDismissed(),
    },
  ],
  [AuditScreenId.Outro]: [
    {
      id: 'dismiss_outro',
      description:
        'Dismiss the audit outro, which carries the report, dashboard, and notebook links.',
      apply: (store) => store.setOutroDismissed(),
    },
  ],
  [ScreenId.MintFailure]: [
    {
      id: 'continue_setup',
      description: 'Continue to MCP and Slack after the skill is saved.',
      apply: (store) => store.setMintHandoff('continue'),
    },
    {
      id: 'dismiss_outro',
      description: 'Exit the wizard from the mint failure screen.',
      apply: (store) => store.setMintHandoff('exit'),
    },
  ],

  // ── MCP install ───────────────────────────────────────────────────────
  [ScreenId.Mcp]: [
    {
      id: 'set_mcp_outcome',
      description:
        'Complete the MCP step. outcome ∈ {installed, skipped}; clients optional.',
      params: {
        outcome: '"installed" | "skipped"',
        clients: 'string[] (optional)',
      },
      apply: (store, params) => {
        const raw = (params.outcome as string) ?? 'skipped';
        const outcome =
          raw === 'installed' ? McpOutcome.Installed : McpOutcome.Skipped;
        const clients = Array.isArray(params.clients)
          ? (params.clients as string[])
          : [];
        store.setMcpComplete(outcome, clients);
      },
    },
  ],
  [McpScreenId.Add]: [
    {
      id: 'set_mcp_outcome',
      description: 'Complete the standalone MCP-add flow.',
      params: { outcome: '"installed" | "skipped"' },
      apply: (store, params) => {
        const raw = (params.outcome as string) ?? 'skipped';
        store.setMcpComplete(
          raw === 'installed' ? McpOutcome.Installed : McpOutcome.Skipped,
        );
      },
    },
  ],
  [McpScreenId.Remove]: [
    {
      id: 'set_mcp_outcome',
      description: 'Complete the standalone MCP-remove flow.',
      params: { outcome: '"installed" | "skipped"' },
      apply: (store, params) => {
        const raw = (params.outcome as string) ?? 'skipped';
        store.setMcpComplete(
          raw === 'installed' ? McpOutcome.Installed : McpOutcome.Skipped,
        );
      },
    },
  ],
  [McpScreenId.SuggestedPrompts]: [
    {
      id: 'dismiss',
      description: 'Dismiss the suggested-prompts step.',
      apply: (store) => store.setMcpSuggestedPromptsDismissed(),
    },
  ],

  [PostHogIntegrationScreenId.EmailProviderOffer]: [
    {
      id: 'dismiss_email_provider_offer',
      description: 'Leave the email provider question.',
      apply: (store) => store.setEmailProviderOfferDone(),
    },
  ],
  [ScreenId.HogInstall]: [
    {
      id: 'dismiss_hog_install',
      description: 'Leave the hog install offer without installing.',
      apply: (store) => store.setHogInstallDone(),
    },
  ],

  // ── Slack ─────────────────────────────────────────────────────────────
  [SelfDrivingScreenId.Github]: [
    {
      id: 'set_github_connected',
      description: 'Resolve the GitHub App connection check',
      params: { connected: 'boolean' },
      apply: (store, params) =>
        store.setGithubConnected(params.connected !== false),
    },
    {
      id: 'decline_github',
      description: 'Answer "I can\'t connect right now" and end the run',
      apply: (store) =>
        store.declineGithub({
          kind: OutroKind.Cancel,
          message: GITHUB_REQUIRED_MESSAGE,
          body: GITHUB_REQUIRED_BODY,
        }),
    },
  ],
  [ScreenId.SlackConnect]: [
    {
      id: 'dismiss_slack',
      description: 'Skip or finish the Connect-Slack step.',
      apply: (store) => store.setSlackStepDismissed(),
    },
    {
      id: 'set_slack_connected',
      description: 'Mark Slack as connected (then dismiss to advance).',
      params: { connected: 'boolean' },
      apply: (store, params) =>
        store.setSlackConnected(params.connected !== false),
    },
  ],

  // ── Overlays ──────────────────────────────────────────────────────────
  [Overlay.ConnectSources]: [
    {
      id: 'finish_connect',
      description:
        'Finish the connect-sources screen, naming the source kinds whose ' +
        'connect page was opened. See read_state.pendingConnect.',
      params: { opened: 'string[] (source kinds)' },
      apply: (store, params) =>
        store.resolvePendingConnect({
          outcome: 'done',
          opened: Array.isArray(params.opened) ? params.opened.map(String) : [],
        }),
    },
    {
      id: 'skip_connect',
      description: 'Skip the connect-sources screen without opening a page.',
      apply: (store) =>
        store.resolvePendingConnect({ outcome: 'skipped', opened: [] }),
    },
  ],
  [Overlay.WizardAsk]: [
    {
      id: 'answer_question',
      description:
        'Resolve the pending wizard_ask request. Supply a complete answers ' +
        'map: { [questionId]: string | string[] }. See read_state.pendingQuestion.',
      params: { answers: 'Record<questionId, string | string[]>' },
      apply: (store, params) => {
        const answers = (params.answers ?? {}) as AskAnswers;
        store.resolvePendingQuestion(answers);
      },
    },
    {
      id: 'cancel_question',
      description: 'Cancel the pending wizard_ask request (sentinel answers).',
      apply: (store) => store.cancelPendingQuestion(),
    },
  ],
  [Overlay.TaskNotice]: [
    {
      id: 'resolve_notice',
      description:
        'Resolve the task-notice overlay a program shows before an optional ' +
        'step. keep=true runs the step, keep=false skips it. See ' +
        'read_state.taskNotice.',
      params: { keep: 'boolean (default true)' },
      apply: (store, params) => store.resolveTaskNotice(params.keep !== false),
    },
  ],
  [Overlay.SettingsOverride]: [
    {
      id: 'backup_and_fix',
      description: 'Back up and fix conflicting .claude/settings.json.',
      apply: (store) => {
        store.backupAndFixSettingsOverride();
      },
    },
  ],
  [Overlay.PortConflict]: [
    {
      id: 'resolve_port_conflict',
      description:
        'Dismiss the port-conflict overlay and retry the OAuth port loop.',
      apply: (store) => store.resolvePortConflict(),
    },
  ],
  [Overlay.ManualAuthCode]: [
    {
      id: 'submit_auth_code',
      description: 'Submit a manually-entered OAuth authorization code.',
      params: { code: 'authorization code' },
      apply: (store, params) =>
        store.submitManualAuthCode(
          requireString('submit_auth_code', params, 'code'),
        ),
    },
    {
      id: 'dismiss_auth_code',
      description: 'Dismiss the manual auth-code overlay without submitting.',
      apply: (store) => store.dismissManualAuthCode(),
    },
  ],
};

/** Actions legal on the given screen — empty array if none. */
export function actionsForScreen(screen: string): DriverAction[] {
  return ACTION_REGISTRY[screen] ?? [];
}
