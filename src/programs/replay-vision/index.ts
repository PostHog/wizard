import type { AbortCase } from '@agent/types';
import {
  Harness,
  Integration,
  Sequence,
  REPLAY_VISION_SUPPORTED,
} from '@shared/constants';
import { FRAMEWORK_REGISTRY } from '@services/frameworks';
import { createSkillProgram } from '../shared/skill-program';
import type {
  NothingToSetUpHelp,
  ProgramConfig,
} from '@programs/program-contract';
import type { Credentials } from '@shared/api';
import { analytics } from '@utils/analytics';
import { REPLAY_VISION_SCOPE_ADDITIONS } from './scopes.js';
import { REPLAY_VISION_POSTHOG_TOOLS } from '../shared/program-scopes';
import {
  platformGatedCiPreRun,
  platformGatedOnReady,
  platformGatedSelection,
  type PlatformGate,
} from '../shared/platform-gated-detection';

const REPLAY_VISION_REPORT_FILE = 'posthog-replay-vision-report.md';

/** What a person reads on a platform session replay does not record. */
function unsupportedPlatformHelp(integration: Integration): NothingToSetUpHelp {
  const name = FRAMEWORK_REGISTRY[integration]?.metadata.name ?? integration;
  return {
    message: `Nothing to set up: session replay isn't available for ${name} projects, and Replay vision needs session recordings to watch`,
    instruction:
      'If this repo also contains a web or mobile app, run the command from that project directory instead.',
    docsLabel: 'See what replay supports:',
    docsUrl: 'https://posthog.com/docs/session-replay',
  };
}

const NO_FRAMEWORK_GUIDANCE = {
  message:
    'Nothing to set up: could not find a Replay Vision compatible framework',
  docsLabel: 'Supported replay platforms:',
  docsUrl: 'https://posthog.com/docs/session-replay',
};

/**
 * `[ABORT]` reasons the replay-vision skill emits when the run can't proceed.
 * Kept in sync with the stop conditions in the skill's `description.md`
 * (context-mill `context/skills/replay-vision`).
 */
export const REPLAY_VISION_ABORT_CASES: AbortCase[] = [
  {
    match: /^replay vision not available for this project$/i,
    message: 'Replay vision is not available for this project',
    body:
      'Every Replay vision scanner endpoint reported that the feature is not ' +
      'available here yet. Session replay setup done so far is kept. See ' +
      'https://posthog.com/docs/replay-vision for availability.',
  },
];

const REPLAY_VISION_GATE: PlatformGate = {
  supported: REPLAY_VISION_SUPPORTED,
  unsupported: unsupportedPlatformHelp,
  // A clean, intentional exit: one event keyed on the platform, so the stops roll up into one series.
  onUnsupported: (integration) =>
    analytics.wizardCapture('replay-vision unsupported platform', {
      integration,
    }),
  noFramework: NO_FRAMEWORK_GUIDANCE,
};

/** The outro's next steps: deploy, check that replay records, and open the scanners. */
function buildReplayVisionNextSteps(credentials: Credentials): {
  heading: string;
  items: string[];
} {
  const appHost = credentials.host.appHost.replace(/\/$/, '');
  const projectUrl = `${appHost}/project/${credentials.projectId}`;
  return {
    heading: 'Before your scanners can run:',
    items: [
      'If this run changed your code, deploy it. Session replay records only from code your users run, so scanners start with the first recording.',
      `Check that "Record user sessions" is on: ${projectUrl}/settings/environment-replay`,
      `See your scanners: ${projectUrl}/replay-vision`,
    ],
  };
}

const base = createSkillProgram({
  // The menu ids this skill `<dir>-<variant>`, and context-mill's
  // `replay-vision/config.yaml` declares a single variant, `setup`. The bare
  // `replay-vision` id does not exist — the orchestrator never installs this
  // (it resolves per-task mini-skills instead), but the linear path does, and
  // aborts `skill-not-found` on a miss.
  skillId: 'replay-vision-setup',
  command: 'replay-vision',
  id: 'replay-vision',
  posthogTools: REPLAY_VISION_POSTHOG_TOOLS,
  description: 'Set up PostHog Replay Vision scanners for your product',
  integrationLabel: 'replay-vision',
  customPrompt:
    'Set up PostHog Replay vision. Run the `replay-vision` skill end-to-end: ' +
    'make sure session replay is recording (server-side enable plus a ' +
    'posthog-js init check), then create the vision scanners the skill ' +
    "defines, scoped to this product's key flows read out of the repo. If " +
    'PostHog is not integrated yet, install and initialize the SDK first as ' +
    'the skill instructs — do not abort. The final report is written to ' +
    `./${REPLAY_VISION_REPORT_FILE}.`,
  successMessage: `Replay vision configured! View the report at ./${REPLAY_VISION_REPORT_FILE}`,
  reportFile: REPLAY_VISION_REPORT_FILE,
  docsUrl: 'https://posthog.com/docs/replay-vision',
  spinnerMessage: 'Setting up Replay vision...',
  estimatedDurationMinutes: 6,
  abortCases: REPLAY_VISION_ABORT_CASES,
  buildOutroNextSteps: (_session, credentials) =>
    buildReplayVisionNextSteps(credentials),
});

/**
 * `wizard replay-vision` — flat skill command on the orchestrator sequence.
 *
 * Makes session replay record (server toggle + client init check), then
 * creates vision scanners scoped to the product's key flows, read out of the
 * repo. The orchestrator runs the `replay-vision` agent flow, the prompts in
 * this program's `agent/` folder: the seed enqueues the install/init tasks
 * (on the `integration-install` and `integration-init` step skills) when the
 * project has no PostHog yet, so the command works on uninstrumented repos
 * instead of aborting.
 *
 * Departures from a plain `createSkillProgram`:
 * - `onReady` detection, so the session carries the framework the
 *   orchestrator's preflight resolves the framework pack with.
 * - `agentFlow` pinned (the id would default to the same value — explicit so
 *   renaming the program can't silently detach the flow).
 * - `ciPreRun` is the headless equivalent of `onReady`. Both come from the
 *   shared platform-gated detection, which support uses too.
 */
export const config: ProgramConfig = {
  // An app on a platform session replay records.
  ...platformGatedSelection(REPLAY_VISION_GATE),
  rankWith: ['decisions'],
  decisions: ['framework', 'web_frontend', 'primary_user_flow'],
  ...base,
  // Orchestrator on pi. The binding routes only; models and efforts come from `DEFAULT_RUN_MODEL` unless `wizard-model-overrides` or a task's prompt sets one.
  binding: {
    sequence: Sequence.orchestrator,
    harness: Harness.pi,
  },
  agentFlow: 'replay-vision',
  agentPrompts: () => import('./agent-prompts').then((m) => m.AGENT_PROMPTS),
  onReady: platformGatedOnReady(REPLAY_VISION_GATE),
  oauthScopeAdditions: REPLAY_VISION_SCOPE_ADDITIONS,
  ciPreRun: platformGatedCiPreRun(REPLAY_VISION_GATE),
};
