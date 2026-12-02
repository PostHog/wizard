import type { Integration } from '@shared/constants';
import { analytics } from '@utils/analytics';
import { detectFramework } from '@services/detection';
import { detectPostHogIntegration } from '@services/detection';
import { gatherFrameworkContext } from '@services/detection';
import { noteDetectedFramework } from '@services/detection';
import { FRAMEWORK_REGISTRY } from '@services/frameworks';
import type {
  CiRunnerContext,
  ProgramConfig,
  ProgramReadyContext,
  ProgramSession,
} from '@programs/program-contract';
import {
  abortExcluded,
  noFrameworkExclusion,
  unsupportedPlatformExclusion,
  type FrameworkHelp,
} from './project-exclusions';

/** The platforms a program runs on, and what it says about the others. */
export interface PlatformGate extends FrameworkHelp {
  supported: ReadonlySet<Integration>;
  /** Counts a stop on a detected but unsupported platform, as the program's own event. */
  onUnsupported?: (integration: Integration) => void;
}

/** The project selection rules of a platform-gated program: an app on a platform it supports. */
export function platformGatedSelection(
  gate: PlatformGate,
): Pick<ProgramConfig, 'appliesTo' | 'exclusion'> {
  return {
    appliesTo: (traits) =>
      traits.projectRole === 'app' &&
      traits.framework !== undefined &&
      gate.supported.has(traits.framework),
    exclusion: (traits) => {
      if (
        traits.projectRole === 'library' ||
        traits.projectRole === 'tooling'
      ) {
        return undefined;
      }
      if (traits.framework === undefined) return noFrameworkExclusion(gate);
      return gate.supported.has(traits.framework)
        ? undefined
        : unsupportedPlatformExclusion(traits.framework, gate);
    },
  };
}

/** The framework of the project, or the nothing-to-set-up stop of one the program cannot run in. */
async function detectSupportedFramework(
  installDir: string,
  gate: PlatformGate,
): Promise<Integration> {
  const integration = await detectFramework(installDir);
  if (!integration) abortExcluded(noFrameworkExclusion(gate));
  if (!gate.supported.has(integration)) {
    gate.onUnsupported?.(integration);
    abortExcluded(unsupportedPlatformExclusion(integration, gate));
  }
  return integration;
}

/**
 * `onReady` for a platform-gated orchestrator program: the full detect on a
 * platform it supports. On any other it only records the framework it found,
 * so the project selection can leave the project out and move the run, or the
 * runner can end it with nothing to set up.
 */
export function platformGatedOnReady(
  gate: PlatformGate,
): (ctx: ProgramReadyContext) => Promise<void> {
  return async (ctx) => {
    const integration = await detectFramework(ctx.session.installDir);
    if (!integration) return;
    if (!gate.supported.has(integration)) {
      ctx.setFrameworkConfig(integration, FRAMEWORK_REGISTRY[integration]);
      return;
    }
    await detectPostHogIntegration(ctx);
  };
}

/**
 * `ciPreRun`, the headless `onReady`: gate the platform, then record the
 * framework on the session.
 * The orchestrator picks the framework's pack from `session.integration`, as
 * the project's `framework` trait; `session.skillId` gets the framework id for
 * the screens that show the skill's source.
 */
export function platformGatedCiPreRun(
  gate: PlatformGate,
): (session: ProgramSession, runner: CiRunnerContext) => Promise<void> {
  return async (session, runner) => {
    const integration = await detectSupportedFramework(
      session.installDir,
      gate,
    );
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
  };
}
