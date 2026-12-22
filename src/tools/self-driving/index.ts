/**
 * `wizard self-driving`: turns on Self-driving for a project through the
 * app's quick setup endpoint, with no agent run. Its screens live in
 * `src/tui/tools/self-driving`.
 */

import type { ToolConfig } from '../types';

export const SELF_DRIVING: ToolConfig = {
  id: 'self-driving',
  command: 'self-driving',
  description: 'Set up PostHog Self-driving for this project',
};

export {
  SELF_DRIVING_STEP_KEYS,
  captureApplied,
  captureFailed,
  capturePlan,
  captureStep,
  type SelfDrivingStepKey,
} from './analytics';
export { applyQuickSetup, fetchQuickSetupPlan, quickSetupPath } from './api';
export {
  AUTOMATIC_PRS_EXPLAINER,
  AUTOMATIC_PRS_NOT_PERMITTED,
  GITHUB_REQUIRED_BODY,
  GITHUB_REQUIRED_MESSAGE,
  PRICING_NOTE,
  SETUP_UNAVAILABLE,
} from './copy';
export {
  AutomaticPrChoice,
  NO_ANSWERS,
  NO_SUGGESTIONS,
  aiConsentUrl,
  answersForPlan,
  automaticPrOptions,
  billingUrl,
  buildApplyBody,
  firstReportLine,
  inboxUrl,
  pickedSuggestionIds,
  setupStep,
  sourceLabels,
  suggestionOptions,
  type SetupAnswers,
  type SetupStep,
} from './plan';
export {
  aiConsentOutro,
  alreadySetUpOutro,
  appliedOutro,
  missingScopesOutro,
  noRepositoryOutro,
  setupErrorOutro,
  wrongProjectOutro,
} from './outro';
export { findProjectMismatch, type ProjectMismatch } from './project-check';
export {
  AUTOMATIC_PRS_SCOPE,
  GITHUB_POLL_SCOPE,
  SELF_DRIVING_SCOPE_ADDITIONS,
  missingRequiredScopes,
} from './scopes';
export type {
  QuickSetupApplyBody,
  QuickSetupPlan,
  QuickSetupState,
  QuickSetupSuggestion,
} from './types';
