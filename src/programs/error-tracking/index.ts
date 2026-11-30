import {
  Harness,
  Integration,
  Sequence,
  DEFAULT_AGENT_MODEL,
} from '@shared/constants';
import { detectFramework } from '@services/detection';
import { FRAMEWORK_REGISTRY } from '@services/frameworks';
import type { ProgramRun } from '@programs/program-contract';
import {
  ERROR_TRACKING_UNSUPPORTED,
  gatherErrorTrackingContext,
} from './framework-context';
import type { ProgramConfig } from '@programs/program-contract';
import type { ProgramSession } from '@programs/program-contract';
import type {
  CiRunnerContext,
  RunnerContext,
} from '@programs/program-contract';
import { preinstallPostHogCliOnce } from '../shared/posthog-cli-preinstall';
import { analytics } from '@utils/analytics';
import { abortNoFrameworkDetected } from '../shared/abort-no-framework';
import {
  abortExcluded,
  frameworkExclusion,
  isFrameworkApp,
  unsupportedPlatformExclusion,
  type FrameworkHelp,
} from '../shared/project-exclusions';
import { sdkUpgradeNextSteps } from '../shared/sdk-upgrade-steps';
import { sdkFeatureGaps } from '@services/project-discovery';

const ERROR_TRACKING_REPORT_FILE = 'posthog-error-tracking-report.md';
const ERROR_TRACKING_DOCS_URL = 'https://posthog.com/docs/error-tracking';

/**
 * Frameworks whose symbol upload shells out to a machine-global `posthog-cli`
 * with no npx / local-dep fallback. The wizard pre-installs the CLI for them
 * because warlock blocks the agent's `npm install -g`. Mirrors
 * `VARIANTS_REQUIRING_POSTHOG_CLI` in the source-maps program, but keyed by
 * wizard `Integration` because here the framework is known before the flow's
 * seed picks an uploader variant (`swift` maps to the `ios` uploader).
 */
export const SYMBOL_UPLOAD_CLI_FRAMEWORKS: ReadonlySet<Integration> = new Set([
  Integration.swift,
  Integration.android,
  Integration.reactNative,
  Integration.flutter,
  Integration.go,
  Integration.rust,
]);

/** What a person reads about a framework the flow has no skill variant for. */
const ERROR_TRACKING_HELP: FrameworkHelp = {
  unsupported: (integration) => ({
    message: `Nothing to set up: the wizard cannot set up error tracking for ${
      FRAMEWORK_REGISTRY[integration]?.metadata.name ?? integration
    } projects yet`,
    docsLabel: 'Set it up manually:',
    docsUrl: ERROR_TRACKING_DOCS_URL,
  }),
};

function abortUnsupportedPlatform(integration: Integration): never {
  // A clean exit, not a crash: an event, never an `error` for captureException.
  analytics.wizardCapture('error tracking unsupported platform', {
    integration,
  });
  abortExcluded(unsupportedPlatformExclusion(integration, ERROR_TRACKING_HELP));
}

/**
 * Prepare the run once the project is known: pre-install posthog-cli when the
 * framework's symbol upload shells out to it, then gather the framework
 * context. See `preinstallPostHogCliOnce` for the once-per-process guard and
 * the warn-don't-fail handling.
 */
async function prepareErrorTrackingRun(
  session: ProgramSession,
  log: RunnerContext['log'],
): Promise<void> {
  const { integration } = session;
  if (integration && SYMBOL_UPLOAD_CLI_FRAMEWORKS.has(integration)) {
    preinstallPostHogCliOnce(
      'error tracking posthog-cli preinstall failed',
      { integration },
      log,
    );
  }
  await gatherErrorTrackingContext(session, log);
}

/**
 * Run instructions for a linear override (`--sequence=linear`), the only
 * sequence that reads `customPrompt`. The orchestrator runs the flow's own
 * prompts, so these spell out the skill-menu lookups its tasks perform.
 */
const ERROR_TRACKING_PROMPT = `Set up PostHog error tracking end-to-end:

1. If PostHog is not integrated yet, install and initialize the SDK first —
   do not abort. Install the "integration-install" skill, then the
   "integration-init" skill (the skill menu's "integration/install" and
   "integration/init" categories), and follow each.

2. Wire up exception capture: install the "error-tracking" skill variant that
   matches this project's platform (\`load_skill_menu\` with
   \`category: "error-tracking"\`) and follow it. Set capture up in one place —
   the SDK's own mechanism, never manual capture calls sprinkled across files.

3. When the platform ships minified bundles or stripped binaries (browser JS,
   React Native, iOS, Android, Flutter, Go, Rust), wire up source-map /
   debug-symbol upload too: install the matching
   "error-tracking-upload-source-maps" skill variant and follow it, including
   credentials and CI. Skip this step on platforms with readable stack traces
   (plain Python, Ruby, PHP, Elixir, JVM servers).

4. On Python, Ruby, and PHP, link each production deploy to its release:
   install the matching "error-tracking-link-releases" skill variant
   (\`python\`, \`ruby\`, or \`php\`) and follow it. Change only the
   production deploy path; local runs, tests, and pull-request builds stay
   as they are.

5. Once every edit is in, run the project's production build and fix what
   this run broke. With upload credentials written, its log shows the
   release and the upload; without them, the build still has to pass.

The final report is written to ./${ERROR_TRACKING_REPORT_FILE}.`;

const ERROR_TRACKING_RUN: ProgramRun = {
  integrationLabel: 'error-tracking',
  customPrompt: () => ERROR_TRACKING_PROMPT,
  successMessage: `Error tracking configured! View the report at ./${ERROR_TRACKING_REPORT_FILE}`,
  reportFile: ERROR_TRACKING_REPORT_FILE,
  docsUrl: ERROR_TRACKING_DOCS_URL,
  spinnerMessage: 'Setting up error tracking...',
  estimatedDurationMinutes: 8,
  // The flow can park on wizard_ask while the user does slow work (mint a
  // personal API key in the browser, run a build and trigger the test
  // error). The orchestrator caps per-task asks itself; this covers the
  // linear fallback.
  askTimeoutMs: 30 * 60 * 1000,
  buildOutroNextSteps: (session) =>
    sdkUpgradeNextSteps(session, ['releaseLinking']),
};

/**
 * `wizard error-tracking` — flat command on the orchestrator sequence.
 *
 * Makes uncaught errors reach PostHog with readable stack traces. The
 * orchestrator runs the `error-tracking` agent flow, the prompts in this
 * program's `agent/` folder: the seed enqueues the install/init tasks (on the
 * `integration-install` and `integration-init` step skills, like
 * replay-vision) when the project has no PostHog yet, then exception capture,
 * then — when the platform needs
 * it — the source-map subgraph adapted from the standalone
 * `upload-source-maps` flow, or, on Python, Ruby and PHP, the `link-releases`
 * task that resolves a release in the production deploy.
 *
 * Departures from a plain `createSkillProgram`:
 * - No `run.skillId`: the flow's tasks resolve per-framework mini-skills
 *   themselves (there is no bare `error-tracking` menu entry), so the intro is
 *   a custom screen rather than the generic skill intro.
 * - `appliesTo` offers the apps on a platform the flow supports, so the
 *   project selection picks the project after login. `onReady` detects the
 *   framework preflight needs in the project the run works in.
 * - The run step's `onRunPrep` runs after the pick (`ciPreRun` headless), so
 *   the posthog-cli pre-install, which the agent cannot do (warlock blocks
 *   \`npm install -g\`), waits for the project.
 * - `agentFlow` pinned (the id would default to the same value — explicit so
 *   renaming the program can't silently detach the flow).
 * - `ciPreRun` is the headless equivalent of `onReady` and the run prep.
 */
export const config: ProgramConfig = {
  // An app with a framework the flow has a skill variant for.
  appliesTo: (traits) =>
    isFrameworkApp(traits) &&
    !ERROR_TRACKING_UNSUPPORTED.has(traits.framework as Integration),
  exclusion: (traits) =>
    frameworkExclusion(traits, ERROR_TRACKING_UNSUPPORTED, ERROR_TRACKING_HELP),
  rankWith: ['agentic', 'decisions'],
  decisions: ['web_frontend', 'server_runtime'],
  // Orchestrator on pi, like metrics. The binding routes only; every stage's
  // model and effort are pinned context-mill side in the flow's frontmatter
  // (`model_pi`/`effort_pi`: terra seed, install and init, sol tasks, luna report).
  binding: {
    sequence: Sequence.orchestrator,
    harness: Harness.pi,
    model: DEFAULT_AGENT_MODEL,
  },
  command: 'error-tracking',
  description:
    'Set up PostHog error tracking, source-map upload and release linking included',
  id: 'error-tracking',
  agentFlow: 'error-tracking',
  agentPrompts: () => import('./agent-prompts').then((m) => m.AGENT_PROMPTS),
  reportFile: ERROR_TRACKING_REPORT_FILE,
  sdkFeature: 'errorTracking',
  // Release linking waits for a PostHog SDK that has it.
  excludedTaskTypes: (_flags, session) =>
    sdkFeatureGaps(session, ['releaseLinking']).some((gap) => gap.blocking)
      ? ['link-releases']
      : [],
  // The framework of the project the run works in, for the flow's preflight.
  onReady: async (ctx) => {
    const integration = await detectFramework(ctx.session.installDir);
    if (integration) {
      ctx.setFrameworkConfig(integration, FRAMEWORK_REGISTRY[integration]);
    }
  },
  // The run's prep waits for the project the selection picks.
  runSteps: { run: { onRunPrep: prepareErrorTrackingRun } },

  // A run in a project with no supported framework stops here, before any agent starts.
  run: (session: ProgramSession): Promise<ProgramRun> => {
    const { integration } = session;
    if (!integration) abortNoFrameworkDetected();
    if (ERROR_TRACKING_UNSUPPORTED.has(integration)) {
      abortUnsupportedPlatform(integration);
    }
    return Promise.resolve(ERROR_TRACKING_RUN);
  },

  ciPreRun: async (
    session: ProgramSession,
    runner: CiRunnerContext,
  ): Promise<void> => {
    const integration = await detectFramework(session.installDir);
    if (!integration) {
      abortNoFrameworkDetected();
    }
    if (ERROR_TRACKING_UNSUPPORTED.has(integration)) {
      abortUnsupportedPlatform(integration);
    }
    session.integration = integration;
    analytics.setTag('integration', integration);
    session.frameworkConfig = FRAMEWORK_REGISTRY[integration];
    session.skillId = integration;

    await prepareErrorTrackingRun(session, runner.log);
  },
};
