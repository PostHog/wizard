import { analytics } from '@utils/analytics';
import type { QuickSetupPlan, QuickSetupState } from './types';

/**
 * Step keys on `wizard: step`. `check_access`, `connect_github`,
 * `enable_signal_sources` and `configure_scouts` keep the agent program's keys,
 * so a funnel over both flows lines up; the rest are steps only this flow has.
 */
export const SELF_DRIVING_STEP_KEYS = {
  confirmProject: 'confirm_project',
  checkAccess: 'check_access',
  connectGithub: 'connect_github',
  enableSignalSources: 'enable_signal_sources',
  configureScouts: 'configure_scouts',
  chooseAutomaticPrs: 'choose_automatic_prs',
  chooseSuggestions: 'choose_suggestions',
} as const;

export type SelfDrivingStepKey =
  (typeof SELF_DRIVING_STEP_KEYS)[keyof typeof SELF_DRIVING_STEP_KEYS];

// Tells these events apart from the agent program's, which had the same tool id.
const FLOW = 'quick_setup';

export function captureStep(
  stepKey: SelfDrivingStepKey,
  status: 'in_progress' | 'completed',
): void {
  analytics.wizardCapture('step', {
    flow: FLOW,
    step_key: stepKey,
    step_name: stepKey,
    status,
  });
}

export function capturePlan(plan: QuickSetupPlan): void {
  analytics.wizardCapture('self-driving plan loaded', {
    flow: FLOW,
    completed: plan.completed,
    github_repository: plan.github_repository,
    ai_data_processing_approved: plan.ai_data_processing_approved,
    billing_paused: plan.billing_pause_detail !== null,
    source_count: plan.sources.length,
    scout_count: plan.scouts.length,
    suggestion_count: plan.suggestions.length,
  });
}

export function captureApplied(
  body: { automatic_implementation: boolean; suggestion_ids?: string[] },
  state: QuickSetupState,
): void {
  analytics.wizardCapture('self-driving setup applied', {
    flow: FLOW,
    automatic_implementation: body.automatic_implementation,
    picked_suggestion_count: body.suggestion_ids?.length ?? 0,
    first_report_status: state.first_report?.status ?? null,
  });
}

export function captureFailed(
  stage: 'plan' | 'apply',
  statusCode: number | undefined,
): void {
  analytics.wizardCapture('self-driving setup failed', {
    flow: FLOW,
    stage,
    status_code: statusCode ?? null,
  });
}
