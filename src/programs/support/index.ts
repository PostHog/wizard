import HOG_PROJECT_TASK from '../shared/hog-project.md';
import { headlessOption, regionOption } from '@shared/headless-mode';
import { Harness, Integration, Sequence } from '@shared/constants';
import type { Credentials } from '@shared/api';
import { analytics } from '@utils/analytics';
import { FRAMEWORK_REGISTRY } from '@services/frameworks';
import type {
  NothingToSetUpHelp,
  ProgramConfig,
} from '@programs/program-contract';
import {
  platformGatedCiPreRun,
  platformGatedOnReady,
  platformGatedSelection,
  type PlatformGate,
} from '../shared/platform-gated-detection';
import { SUPPORT_SCOPE_ADDITIONS } from './scopes.js';

const SUPPORT_REPORT_FILE = 'posthog-support-report.md';
const SUPPORT_DOCS_URL = 'https://posthog.com/docs/support';

/**
 * Platforms whose pages can load posthog-js, which carries the Support widget
 * and the `posthog.conversations` API: browser frameworks, plus server-rendered
 * frameworks whose templates take the PostHog snippet. Mobile SDKs and
 * backend-only languages have no widget, so the run would only flip a toggle.
 */
export const SUPPORT_SUPPORTED: ReadonlySet<Integration> = new Set([
  Integration.nextjs,
  Integration.nuxt,
  Integration.vue,
  Integration.reactRouter,
  Integration.tanstackStart,
  Integration.tanstackRouter,
  Integration.angular,
  Integration.astro,
  Integration.sveltekit,
  Integration.javascript_web,
  Integration.django,
  Integration.flask,
  Integration.fastapi,
  Integration.laravel,
  Integration.rails,
]);

/** What a person reads on a platform the chat widget does not run on. */
function unsupportedPlatformHelp(integration: Integration): NothingToSetUpHelp {
  const name = FRAMEWORK_REGISTRY[integration]?.metadata.name ?? integration;
  return {
    message: `Nothing to set up: the Support widget runs in the browser, so the wizard cannot add it to ${name} projects`,
    instruction:
      'If this repo also contains a web app, run the command from that project directory instead.',
    body: 'Email, Slack and the other Support channels need no code.',
    docsLabel: 'Set up Support manually:',
    docsUrl: SUPPORT_DOCS_URL,
  };
}

const SUPPORT_GATE: PlatformGate = {
  supported: SUPPORT_SUPPORTED,
  unsupported: unsupportedPlatformHelp,
  // A clean, intentional exit: one event keyed on the platform.
  onUnsupported: (integration) =>
    analytics.wizardCapture('support unsupported platform', { integration }),
  noFramework: {
    message:
      'Nothing to set up: could not find a web app to add the Support widget to',
    docsLabel: 'Set up Support manually:',
    docsUrl: SUPPORT_DOCS_URL,
  },
};

/** The outro's next steps: deploy, turn the widget on, connect a channel. */
function buildSupportNextSteps(credentials: Credentials): {
  heading: string;
  items: string[];
} {
  const appHost = credentials.host.appHost.replace(/\/$/, '');
  const settingsUrl = `${appHost}/project/${credentials.projectId}/support/settings`;
  return {
    heading: 'Before customers can reach you:',
    items: [
      'If this run changed your code, deploy it. The widget only shows on pages your users load.',
      `Turn on the in-app widget and set its allowed domains: ${settingsUrl}`,
      'On the same page, connect email, Slack, Teams or GitHub so those tickets land in one inbox',
    ],
  };
}

/**
 * `wizard support` — set up PostHog Support (code name: conversations).
 *
 * Runs the `support` orchestrator flow (the prompts in this program's `agent/` folder):
 * the seed queues install/init when PostHog is missing, then enables the
 * product server-side, makes sure the posthog-js init doesn't cancel the
 * widget, wires identification, and writes the report.
 *
 * The widget itself stays off after `products-enable` (no MCP tool sets
 * `widgetEnabled` yet), so the outro links the setting.
 */
export const config: ProgramConfig = {
  // An app on a platform the chat widget runs on.
  ...platformGatedSelection(SUPPORT_GATE),
  rankWith: ['decisions'],
  command: 'support',
  description: 'Set up PostHog Support and its in-app chat widget',
  id: 'support',
  closingTasks: [HOG_PROJECT_TASK],
  binding: {
    sequence: Sequence.orchestrator,
    harness: Harness.pi,
  },
  // Explicit so renaming the program can't silently detach the flow.
  agentFlow: 'support',
  agentPrompts: () => import('./agent-prompts').then((m) => m.AGENT_PROMPTS),
  handoffNotebook: true,
  onReady: platformGatedOnReady(SUPPORT_GATE),
  ciPreRun: platformGatedCiPreRun(SUPPORT_GATE),
  oauthScopeAdditions: SUPPORT_SCOPE_ADDITIONS,
  cliOptions: { ...headlessOption, ...regionOption },
  run: {
    integrationLabel: 'support',
    successMessage: 'Support enabled! Turn on the in-app widget to finish.',
    reportFile: SUPPORT_REPORT_FILE,
    docsUrl: SUPPORT_DOCS_URL,
    spinnerMessage: 'Setting up PostHog Support...',
    estimatedDurationMinutes: 5,
    buildOutroNextSteps: (_session, credentials) =>
      buildSupportNextSteps(credentials),
  },
};
