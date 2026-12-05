import { nothingToSetUp } from '@programs/program-contract';
import { CI_TRUST_SCOPE_ADDITIONS } from '@shared/constants';
import type { ProgramConfig } from '@programs/program-contract';
import type { ProgramRun } from '@programs/program-contract';
import type { ProgramSession } from '@programs/program-contract';
import { OutroKind } from '@shared/outro';
import type { RunnerContext } from '@programs/program-contract';
import {
  buildSourceMapsUploadPrompt,
  SOURCE_MAPS_DETECTION_FAILED_PROMPT,
} from './prompt.js';
import {
  SOURCE_MAPS_ABORT_CASES,
  SOURCE_MAPS_CONTEXT_KEYS,
  VARIANTS_REQUIRING_HOG,
  VARIANT_DISPLAY_NAME,
  type SkillVariant,
} from './detect.js';
import { detectSourceMapsProjects } from './detect-agentic.js';
import { warnWithoutHogOnce } from '../shared/hog-check';
import { writeHogProjectFiles } from '../shared/hog-project-files';
import { requestCiTrustAfterSetup } from '../shared/ci-trust';
import {
  NEEDS_POSTHOG,
  UNSUPPORTED_PLATFORM,
} from '../shared/project-exclusions';

const REPORT_FILE = 'posthog-source-maps-report.md';
const DOCS_URL = 'https://posthog.com/docs/error-tracking/upload-source-maps';

/**
 * Warn when a variant whose upload runs hog from the machine
 * (`VARIANTS_REQUIRING_HOG`) finds no hog. See `warnWithoutHogOnce` for the
 * once-per-process guard.
 */
function checkHog(
  variant: SkillVariant,
  installDir: string,
  log: RunnerContext['log'],
): void {
  warnWithoutHogOnce('source maps hog missing', { variant }, installDir, log);
}

/**
 * Classify the project the selection picked for source-map upload, and keep
 * the variant the prompt loads. The scan runs in that project, so its own
 * entry is the root; a build target nested below it follows.
 */
async function prepSourceMapsRun(
  session: ProgramSession,
  log: RunnerContext['log'],
): Promise<void> {
  log.info('Checking how this project builds...');
  const { projects } = await detectSourceMapsProjects(session);
  const project =
    projects.find((p) => p.path === '.' && p.instrumentable) ??
    projects.find((p) => p.instrumentable);
  // The picked project builds nothing the upload supports, and a folder below it does: say where the run works.
  if (project?.variant && project.path !== '.') {
    log.info(
      `Source maps are set up in ./${project.path}, the build inside the project you picked.`,
    );
  }
  if (!project?.variant) {
    const blocked = projects.find((p) => p.path === '.') ?? projects[0];
    // The project has a build the upload supports but no PostHog SDK, or no such build at all.
    const exclusion =
      blocked?.variant && !blocked.hasPostHog
        ? NEEDS_POSTHOG
        : UNSUPPORTED_PLATFORM;
    throw nothingToSetUp({
      ...exclusion,
      help: {
        message: `Nothing to set up: ${
          blocked?.reason ??
          'could not find a project here to set source-map upload up in'
        }`,
        docsLabel: 'Upload source maps manually:',
        docsUrl: DOCS_URL,
      },
    });
  }
  const context = session.frameworkContext;
  context[SOURCE_MAPS_CONTEXT_KEYS.selectedVariant] = project.variant;
  context[SOURCE_MAPS_CONTEXT_KEYS.selectedDisplayName] =
    VARIANT_DISPLAY_NAME[project.variant];
  context[SOURCE_MAPS_CONTEXT_KEYS.selectedPath] = project.path;
}

export const config: ProgramConfig = {
  // An app that has PostHog, or whose manifests do not say either way.
  appliesTo: (traits) =>
    traits.projectRole === 'app' && traits.posthogInstalled !== 'no',
  exclusion: (traits) =>
    traits.projectRole === 'app' && traits.posthogInstalled === 'no'
      ? NEEDS_POSTHOG
      : undefined,
  rankWith: ['decisions'],
  decisions: ['ships_minified_js', 'build_tool', 'deploy_platform'],
  command: 'upload-source-maps',
  description: 'Upload source maps to PostHog Error Tracking',
  id: 'error-tracking-upload-source-maps',
  // No health-check screen in the TUI flow; the run skips the readiness check.
  healthCheck: false,
  reportFile: REPORT_FILE,
  requires: ['posthog-integration'],
  // After the project selection, the prep classifies the picked project.
  runSteps: { run: { onRunPrep: prepSourceMapsRun } },
  oauthScopeAdditions: CI_TRUST_SCOPE_ADDITIONS,
  afterSuccess: async (session, runner) => {
    await writeHogProjectFiles(session, runner);
    await requestCiTrustAfterSetup(session, runner);
  },

  run: (
    session: ProgramSession,
    runner: RunnerContext,
  ): Promise<ProgramRun> => {
    // The runner resolves this run again on the session its prep wrote to, so the variant is read from there.
    const readSelection = () => {
      const context = session.frameworkContext;
      const variant = context[SOURCE_MAPS_CONTEXT_KEYS.selectedVariant] as
        | SkillVariant
        | undefined;
      const displayName = context[
        SOURCE_MAPS_CONTEXT_KEYS.selectedDisplayName
      ] as string | undefined;
      const projectPath = context[SOURCE_MAPS_CONTEXT_KEYS.selectedPath] as
        | string
        | undefined;
      const skillId = variant
        ? `error-tracking-upload-source-maps-${variant}`
        : undefined;
      return { variant, displayName, projectPath, skillId };
    };

    return Promise.resolve({
      integrationLabel: 'error-tracking-upload-source-maps',
      // Skill is installed by the agent (after the API-key choice is made)
      // rather than pre-installed by the runner, so leave skillId unset.
      successMessage: 'Source maps wired up!',
      reportFile: REPORT_FILE,
      docsUrl: DOCS_URL,
      spinnerMessage: 'Wiring up source maps...',
      estimatedDurationMinutes: 3,
      abortCases: SOURCE_MAPS_ABORT_CASES,
      // The flow parks on wizard_ask while the user does slow work — create
      // a personal API key in the browser (STEP 1), or run a production
      // build, trigger the test error, and check Error Tracking (STEP 8).
      // The 5-minute default cancels the question mid-task and the agent
      // wraps up to the outro, so give these answers half an hour.
      askTimeoutMs: 30 * 60 * 1000,

      customPrompt: (ctx) => {
        const { variant, displayName, projectPath, skillId } = readSelection();
        if (!skillId || !variant) {
          // No project was selected — abort with a structured signal so the
          // runner renders a friendly outro.
          return SOURCE_MAPS_DETECTION_FAILED_PROMPT;
        }

        if (VARIANTS_REQUIRING_HOG.has(variant))
          checkHog(variant, session.installDir, runner.log);

        const uiHost = ctx.host.appHost.replace(/\/$/, '');

        return buildSourceMapsUploadPrompt({
          displayName,
          variant,
          skillId,
          projectPath,
          projectId: ctx.projectId,
          host: ctx.host.apiHost,
          apiKeyUrl: `${uiHost}/source-maps-key`,
          uiHost,
          reportFile: REPORT_FILE,
        });
      },

      postRun: () => {
        // Stash a hint for the outro about what variant we shipped.
        const { variant } = readSelection();
        if (variant) {
          runner.setFrameworkContext('sourceMapsCompletedVariant', variant);
        }
        return Promise.resolve();
      },

      buildOutroData: () => {
        // SourceMapsOutroScreen renders static "what we did + how it works"
        // guidance, so no per-run `changes` list is needed here.
        return {
          kind: OutroKind.Success as const,
          message: 'Source maps wired up!',
          reportFile: REPORT_FILE,
          docsUrl: DOCS_URL,
        };
      },
    });
  },
};

export {
  SOURCE_MAPS_ABORT_CASES,
  SOURCE_MAPS_CONTEXT_KEYS,
  VARIANT_DISPLAY_NAME,
  VARIANTS_REQUIRING_HOG,
  MANUAL_SDK_VARIANTS,
  type SkillVariant,
  type SourceMapsDetectError,
} from './detect.js';

export {
  detectSourceMapsProjects,
  type DetectedProject,
  type DetectionReport,
} from './detect-agentic.js';
