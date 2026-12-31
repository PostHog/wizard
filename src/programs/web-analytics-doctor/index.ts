import type { ProgramConfig } from '@programs/program-contract';
import { createSkillProgram } from '../shared/skill-program.js';
import {
  detectWebAnalyticsPrerequisites,
  WEB_ANALYTICS_ABORT_CASES,
} from './detect.js';
import { hasPostHog, NEEDS_POSTHOG } from '../shared/project-exclusions';

const REPORT_FILE = 'posthog-web-analytics-report.md';
const DOCS_URL = 'https://posthog.com/docs/web-analytics';

export const config: ProgramConfig = {
  // An app with a web frontend that PostHog is in.
  appliesTo: (traits) =>
    traits.projectRole === 'app' &&
    traits.webFrontend === 'yes' &&
    hasPostHog(traits),
  exclusion: (traits) => {
    if (traits.projectRole !== 'app') return undefined;
    if (traits.webFrontend !== 'yes') {
      return { reason: 'no-web-frontend', label: 'no web frontend' };
    }
    return hasPostHog(traits) ? undefined : NEEDS_POSTHOG;
  },
  ...createSkillProgram({
    skillId: 'web-analytics-doctor',
    command: 'web-analytics',
    id: 'web-analytics-doctor',
    posthogTools: [
      'docs-search',
      'execute-sql',
      'project-get',
      'project-settings-update',
    ],
    description: 'Audit and fix your PostHog web analytics setup',
    integrationLabel: 'web-analytics-doctor',
    customPrompt:
      "Run the web-analytics-doctor skill to check this project's PostHog web " +
      'analytics setup. Audit read-only first, then present the findings to the ' +
      'user with a single wizard_ask multi-select and apply only the fixes they ' +
      'choose — editing project code and/or PostHog project settings via the ' +
      'MCP — before writing the report.',
    successMessage:
      'Web analytics check complete! You can view the report at ./posthog-web-analytics-report.md',
    reportFile: REPORT_FILE,
    docsUrl: DOCS_URL,
    spinnerMessage: 'Checking your web analytics setup...',
    estimatedDurationMinutes: 5,
    requires: ['posthog-integration'],
    abortCases: WEB_ANALYTICS_ABORT_CASES,
  }),
  onReady: (ctx) =>
    detectWebAnalyticsPrerequisites(ctx.session, ctx.setFrameworkContext),
  parentCommand: 'audit',
};

export {
  detectWebAnalyticsPrerequisites,
  WEB_ANALYTICS_ABORT_CASES,
  type WebAnalyticsDetectError,
} from './detect.js';
