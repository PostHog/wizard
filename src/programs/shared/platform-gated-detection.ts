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
  abortNoFrameworkDetected,
  type NoFrameworkGuidance,
} from './abort-no-framework';
import {
  UNSUPPORTED_FRAMEWORK,
  UNSUPPORTED_PLATFORM,
} from './project-exclusions';

/** The platforms a program runs on, and how it stops on the others. */
export interface PlatformGate {
  supported: ReadonlySet<Integration>;
  /** Throws the program's own `ProgramAbort` for a detected but unsupported platform. */
  abortUnsupported: (integration: Integration) => never;
  /** Overrides the no-framework abort's message and docs link. */
  noFramework?: NoFrameworkGuidance;
}

/** The project selection rules of a platform-gated program: an app on a platform it supports. */
export function platformGatedSelection(
  gate: Pick<PlatformGate, 'supported'>,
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
      if (traits.framework === undefined) return UNSUPPORTED_FRAMEWORK;
      return gate.supported.has(traits.framework)
        ? undefined
        : UNSUPPORTED_PLATFORM;
    },
  };
}

async function detectSupportedFramework(
  installDir: string,
  gate: PlatformGate,
): Promise<Integration> {
  const integration = await detectFramework(installDir);
  if (!integration) {
    abortNoFrameworkDetected(gate.noFramework);
  }
  if (!gate.supported.has(integration)) {
    gate.abortUnsupported(integration);
  }
  return integration;
}

/**
 * `onReady` for a platform-gated orchestrator program: stop on an
 * unsupported platform, then run the full detect.
 *
 * The gate runs on its own `detectFramework` call before the full detect
 * writes to the store: store setters replace the session with a shallow copy,
 * so `ctx.session` read after `detectPostHogIntegration` would be stale.
 */
export function platformGatedOnReady(
  gate: PlatformGate,
): (ctx: ProgramReadyContext) => Promise<void> {
  return async (ctx) => {
    await detectSupportedFramework(ctx.session.installDir, gate);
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
