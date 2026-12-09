/** The project selection rules several programs share: what counts as an app, and the reasons a project is left out. */

import type { Integration } from '@shared/constants';
import {
  nothingToSetUp,
  type NothingToSetUpHelp,
  type ProjectExclusion,
  type Traits,
} from '@programs/program-contract';
import {
  noFrameworkHelp,
  type NoFrameworkGuidance,
} from './abort-no-framework';
import { wizardCommand } from '@shared/launcher';

export const HAS_POSTHOG: ProjectExclusion = {
  reason: 'has-posthog',
  label: 'already has PostHog',
};

export const NEEDS_POSTHOG: ProjectExclusion = {
  reason: 'needs-posthog',
  label: 'needs PostHog installed first',
  // The scan reads a project's own manifests, so it misses PostHog in a shared package or a snippet.
  guess: true,
  help: {
    message: 'Nothing to set up: PostHog is not installed here yet',
    instruction: `Run \`${wizardCommand()}\` first to install PostHog.`,
  },
};

/** A project with no framework the wizard knows: a program that needs one cannot run in it. */
export const UNSUPPORTED_FRAMEWORK: ProjectExclusion = {
  reason: 'unsupported-framework',
  label: 'unsupported framework',
  blocking: true,
  help: noFrameworkHelp(),
};

export const UNSUPPORTED_PLATFORM: ProjectExclusion = {
  reason: 'unsupported-platform',
  label: 'not supported on this platform yet',
  blocking: true,
};

/** What a program says about a project it leaves out for its platform or its missing framework. */
export type FrameworkHelp = {
  /** Overrides the no-framework words and docs link. */
  noFramework?: NoFrameworkGuidance;
  /** The words for a framework the program does not support. */
  unsupported?: (integration: Integration) => NothingToSetUpHelp;
};

/** An app with a framework the wizard knows. */
export const isFrameworkApp = (traits: Traits): boolean =>
  traits.projectRole === 'app' && traits.framework !== undefined;

/** Whether the project depends on a PostHog SDK. */
export const hasPostHog = (traits: Traits): boolean =>
  traits.posthogInstalled === 'yes';

/** The exclusion of a project with no supported framework, with the program's own words. */
export const noFrameworkExclusion = (help?: FrameworkHelp): ProjectExclusion =>
  help?.noFramework
    ? { ...UNSUPPORTED_FRAMEWORK, help: noFrameworkHelp(help.noFramework) }
    : UNSUPPORTED_FRAMEWORK;

/** The exclusion of a project on a platform the program does not support, with the program's own words. */
export const unsupportedPlatformExclusion = (
  integration: Integration,
  help?: FrameworkHelp,
): ProjectExclusion => ({
  ...UNSUPPORTED_PLATFORM,
  detected: integration,
  ...(help?.unsupported && { help: help.unsupported(integration) }),
});

/**
 * Why a program that needs a framework leaves a project out. A library or
 * tooling package gets no answer here, so the shared reasons name it.
 */
export function frameworkExclusion(
  traits: Traits,
  unsupported?: ReadonlySet<Integration>,
  help?: FrameworkHelp,
): ProjectExclusion | undefined {
  if (traits.projectRole === 'library' || traits.projectRole === 'tooling') {
    return undefined;
  }
  if (traits.framework === undefined) return noFrameworkExclusion(help);
  if (unsupported?.has(traits.framework)) {
    return unsupportedPlatformExclusion(traits.framework, help);
  }
  return undefined;
}

/** Stop a run for one exclusion: nothing to set up, with the exclusion's reason and words. */
export function abortExcluded(exclusion: ProjectExclusion): never {
  throw nothingToSetUp(exclusion);
}

/** The first eligible project: the default of a program whose eligible projects all hold what it works on. */
export const firstEligible = (
  eligible: readonly { path: string }[],
): string | undefined => eligible[0]?.path;
