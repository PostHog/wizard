import HOG_PROJECT_TASK from '../shared/hog-project.md';
import type { ProgramConfig } from '@programs/program-contract';
import { WIZARD_TOOL_NAMES } from '@agent';
import { detectRevenuePrerequisites, REVENUE_ABORT_CASES } from './detect.js';
import {
  firstEligible,
  hasPostHog,
  NEEDS_POSTHOG,
} from '../shared/project-exclusions';

const hasStripe = (traits: { installedSdks?: readonly string[] }): boolean =>
  traits.installedSdks?.includes('stripe') === true;

export const config: ProgramConfig = {
  // A project with both PostHog and Stripe: revenue events come from where Stripe is.
  appliesTo: (traits) => hasPostHog(traits) && hasStripe(traits),
  exclusion: (traits) =>
    hasPostHog(traits)
      ? { reason: 'needs-stripe', label: 'no Stripe SDK found' }
      : NEEDS_POSTHOG,
  defaultProject: firstEligible,
  rankWith: ['decisions'],
  decisions: ['billing_code'],
  command: 'revenue-analytics',
  description: 'Set up PostHog for Revenue Analytics',
  id: 'revenue-analytics-setup',
  closingTasks: [HOG_PROJECT_TASK],
  skillId: 'revenue-analytics-setup',
  onReady: (ctx) =>
    detectRevenuePrerequisites(ctx.session, ctx.setFrameworkContext),
  allowedTools: ['Agent'],
  disallowedTools: [WIZARD_TOOL_NAMES.wizardAsk],
  run: {
    skillId: 'revenue-analytics-setup',
    integrationLabel: 'revenue-analytics-setup',
    customPrompt: () => 'Set up revenue analytics for this project.',
    successMessage: 'Revenue analytics configured!',
    reportFile: 'posthog-revenue-report.md',
    docsUrl: 'https://posthog.com/docs/revenue-analytics',
    spinnerMessage: 'Setting up revenue analytics...',
    estimatedDurationMinutes: 5,
    abortCases: REVENUE_ABORT_CASES,
  },
  requires: ['posthog-integration'],
};

export {
  detectRevenuePrerequisites,
  POSTHOG_SDKS,
  STRIPE_SDKS,
  type RevenueDetectError,
} from './detect.js';
