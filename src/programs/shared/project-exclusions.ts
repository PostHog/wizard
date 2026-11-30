/** The project selection rules several programs share: what counts as an app, and the reasons a project is left out. */

import type { Integration } from '@shared/constants';
import type { ProjectExclusion, Traits } from '@programs/program-contract';

export const HAS_POSTHOG: ProjectExclusion = {
  reason: 'has-posthog',
  label: 'already has PostHog',
};

export const NEEDS_POSTHOG: ProjectExclusion = {
  reason: 'needs-posthog',
  label: 'needs PostHog installed first',
};

export const UNSUPPORTED_FRAMEWORK: ProjectExclusion = {
  reason: 'unsupported-framework',
  label: 'unsupported framework',
};

export const UNSUPPORTED_PLATFORM: ProjectExclusion = {
  reason: 'unsupported-platform',
  label: 'not supported on this platform yet',
};

/** An app with a framework the wizard knows. */
export const isFrameworkApp = (traits: Traits): boolean =>
  traits.projectRole === 'app' && traits.framework !== undefined;

/** Whether the project depends on a PostHog SDK. */
export const hasPostHog = (traits: Traits): boolean =>
  traits.posthogInstalled === 'yes';

/**
 * Why a program that needs a framework leaves a project out. A library or
 * tooling package gets no answer here, so the shared reasons name it.
 */
export function frameworkExclusion(
  traits: Traits,
  unsupported?: ReadonlySet<Integration>,
): ProjectExclusion | undefined {
  if (traits.projectRole === 'library' || traits.projectRole === 'tooling') {
    return undefined;
  }
  if (traits.framework === undefined) return UNSUPPORTED_FRAMEWORK;
  if (unsupported?.has(traits.framework)) return UNSUPPORTED_PLATFORM;
  return undefined;
}

/** The first eligible project: the default of a program whose eligible projects all hold what it works on. */
export const firstEligible = (
  eligible: readonly { path: string }[],
): string | undefined => eligible[0]?.path;
