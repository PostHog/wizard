import HOG_PROJECT_TASK from '../shared/hog-project.md';
import { headlessOption, regionOption } from '@shared/headless-mode';
import { Harness, Integration, Sequence } from '@shared/constants';
import { analytics } from '@utils/analytics';
import { detectPostHogIntegration } from '@services/detection';
import { detectFramework } from '@services/detection';
import { gatherFrameworkContext } from '@services/detection';
import { noteDetectedFramework } from '@services/detection';
import { FRAMEWORK_REGISTRY } from '@services/frameworks';
import type { ProgramConfig } from '@programs/program-contract';
import type { ProgramSession } from '@programs/program-contract';
import type { CiRunnerContext } from '@programs/program-contract';
import { abortNoFrameworkDetected } from '../shared/abort-no-framework';
import {
  abortExcluded,
  frameworkExclusion,
  isFrameworkApp,
  unsupportedPlatformExclusion,
  type FrameworkHelp,
} from '../shared/project-exclusions';
import { FEATURE_FLAGS_SCOPE_ADDITIONS } from './scopes.js';

const FEATURE_FLAGS_REPORT_FILE = 'posthog-feature-flags-report.md';
const FEATURE_FLAGS_DOCS_URL = 'https://posthog.com/docs/feature-flags';

export const FEATURE_FLAGS_STEP_SKILL_ID = 'integration-feature-flags';

/** KMP skill variants carry no `framework` tag, so orchestrator preflight aborts every KMP run. */
export const FEATURE_FLAGS_UNSUPPORTED: ReadonlySet<Integration> = new Set([
  Integration.kmp,
]);

/** What a person reads about a framework the flow has no skill variant for. */
const FEATURE_FLAGS_HELP: FrameworkHelp = {
  unsupported: (integration) => ({
    message: `Nothing to set up: the wizard cannot set up feature flags for ${
      FRAMEWORK_REGISTRY[integration]?.metadata.name ?? integration
    } projects yet`,
    docsLabel: 'Set them up manually:',
    docsUrl: FEATURE_FLAGS_DOCS_URL,
  }),
};

function abortUnsupportedPlatform(integration: Integration): never {
  analytics.wizardCapture('feature flags unsupported platform', {
    integration,
  });
  abortExcluded(unsupportedPlatformExclusion(integration, FEATURE_FLAGS_HELP));
}

export const config: ProgramConfig = {
  // An app with a framework the flow has a skill variant for.
  appliesTo: (traits) =>
    isFrameworkApp(traits) &&
    !FEATURE_FLAGS_UNSUPPORTED.has(traits.framework as Integration),
  exclusion: (traits) =>
    frameworkExclusion(traits, FEATURE_FLAGS_UNSUPPORTED, FEATURE_FLAGS_HELP),
  rankWith: ['decisions'],
  command: 'feature-flags',
  description: 'Set up example PostHog feature flags',
  id: 'feature-flags',
  closingTasks: [HOG_PROJECT_TASK],
  binding: {
    sequence: Sequence.orchestrator,
    harness: Harness.pi,
  },
  agentFlow: 'feature-flags',
  agentPrompts: () => import('./agent-prompts').then((m) => m.AGENT_PROMPTS),
  handoffNotebook: true,
  // The intro blocks Continue until a supported framework is detected.
  onReady: (ctx) => detectPostHogIntegration(ctx),
  oauthScopeAdditions: FEATURE_FLAGS_SCOPE_ADDITIONS,
  cliOptions: { ...headlessOption, ...regionOption },
  run: {
    integrationLabel: 'feature-flags',
    successMessage: 'Feature flags wired in!',
    reportFile: FEATURE_FLAGS_REPORT_FILE,
    docsUrl: FEATURE_FLAGS_DOCS_URL,
    spinnerMessage: 'Setting up your first feature flags...',
    estimatedDurationMinutes: 5,
    buildOutroNextSteps: () => ({
      heading: 'Next steps',
      items: [
        'Open your app and load the page or endpoint that evaluates each flag',
        "Find the evaluation on each flag's page in PostHog (it can take a few minutes to show up)",
        "Turn the flags on when you're ready",
      ],
    }),
  },

  // Headless `onReady`, as in posthog-integration, with the framework as the skill id.
  ciPreRun: async (
    session: ProgramSession,
    runner: CiRunnerContext,
  ): Promise<void> => {
    const integration = await detectFramework(session.installDir);
    if (!integration) {
      abortNoFrameworkDetected();
    }
    if (FEATURE_FLAGS_UNSUPPORTED.has(integration)) {
      abortUnsupportedPlatform(integration);
    }
    session.integration = integration;
    analytics.setTag('integration', integration);

    const frameworkConfig = FRAMEWORK_REGISTRY[integration];
    session.frameworkConfig = frameworkConfig;
    session.skillId = integration;

    const context = await gatherFrameworkContext(frameworkConfig, {
      installDir: session.installDir,
      debug: session.debug,
      ci: true,
      benchmark: session.benchmark,
      yaraReport: session.yaraReport,
    });
    for (const [key, value] of Object.entries(context)) {
      if (!(key in session.frameworkContext)) {
        session.frameworkContext[key] = value;
      }
    }
    noteDetectedFramework(session, frameworkConfig, context, runner.log);
  },
};
