import type { ProgramConfig } from '@programs/program-contract';
import { POSTHOG_DOCS_URL } from '@shared/constants.js';
import { AGENT_SKILL_SCOPE_ADDITIONS } from './scopes.js';
import { hasPostHog, NEEDS_POSTHOG } from '../shared/project-exclusions';

// Generic skill program — runs an arbitrary context-mill skill chosen at
// dispatch time (session.skillId) rather than a registered named program.
// Backs `wizard skill <name>` and the narrow `audit` leaves (events,
// feature-flags, identify, session-replay, autocapture); each injects its
// skillId onto the config, which lands on session.skillId before the run.
//
// The `run` recipe is a function rather than a static block because the
// skillId isn't known until dispatch. Without a `run` recipe runProgram fails
// with "has no run configuration" and the skill never executes — so we derive
// generic run metadata from the resolved skill id at run time.
export const config: ProgramConfig = {
  // A project PostHog is in: these skills audit or extend an existing setup.
  appliesTo: hasPostHog,
  exclusion: () => NEEDS_POSTHOG,
  id: 'agent-skill',
  description: 'Run an arbitrary context-mill skill',
  allowedTools: ['Agent'],
  oauthScopeAdditions: AGENT_SKILL_SCOPE_ADDITIONS,
  run: (session) => {
    const skillId = session.skillId ?? 'agent-skill';
    const provider = /^migrate-email-(.+)$/.exec(skillId)?.[1];
    return Promise.resolve({
      skillId,
      analyticsTags: provider ? { migrated_from: provider } : undefined,
      integrationLabel: skillId,
      spinnerMessage: `Running ${skillId}...`,
      successMessage: `${skillId} complete!`,
      estimatedDurationMinutes: 5,
      reportFile: `posthog-${skillId}-report.md`,
      docsUrl: POSTHOG_DOCS_URL,
      // The integration skills' conclude step mirrors the report into a notebook.
      handoffNotebook: skillId.startsWith('integration-'),
    });
  },
};
