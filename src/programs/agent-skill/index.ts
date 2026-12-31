import type { ProgramConfig } from '@programs/program-contract';
import { POSTHOG_DOCS_URL } from '@shared/constants.js';
import { AGENT_SKILL_SCOPE_ADDITIONS } from './scopes.js';
import { hasPostHog, NEEDS_POSTHOG } from '../shared/project-exclusions';
import {
  REPLAY_VISION_POSTHOG_TOOLS,
  SPEND_AUDIT_POSTHOG_TOOLS,
  WAREHOUSE_DESTINATION_POSTHOG_TOOLS,
  WAREHOUSE_SOURCE_POSTHOG_TOOLS,
} from '../shared/program-scopes';

const SKILL_POSTHOG_TOOLS: Readonly<Record<string, readonly string[]>> = {
  'audit-autocapture': ['execute-sql'],
  'audit-events': ['execute-sql'],
  'audit-feature-flags': ['execute-sql', 'feature-flag-get-all'],
  'audit-identify': ['execute-sql'],
  'audit-session-replay': ['execute-sql', 'project-get'],
  'creating-product-tours': ['create-feature-flag', 'feature-flag-get-all'],
  'data-warehouse-destination': WAREHOUSE_DESTINATION_POSTHOG_TOOLS,
  'data-warehouse-source': WAREHOUSE_SOURCE_POSTHOG_TOOLS,
  'events-audit': [
    'dashboard-create',
    'execute-sql',
    'insight-create',
    'notebooks-add-cell',
    'notebooks-create-markdown',
    'notebooks-get',
  ],
  'instrument-mcp-analytics': ['project-get', 'projects-get'],
  'instrument-session-replay': [
    'execute-sql',
    'products-enable',
    'project-get',
    'vision-scanners-estimate',
  ],
  integration: [
    'dashboard-create',
    'external-data-sources-list',
    'external-data-sources-wizard',
    'insight-create',
    'notebooks-add-cell',
    'notebooks-create-markdown',
  ],
  'migrate-email': [
    'execute-sql',
    'integrations-domain-connect-apply-url-create',
    'integrations-domain-connect-check-retrieve',
    'integrations-email-create',
    'integrations-email-verify-create',
    'integrations-list',
    'project-get',
    'projects-get',
    'suppressions-add',
    'switch-project',
    'workflows-make-email-template-transactional-execute',
    'workflows-make-email-template-transactional-prepare',
  ],
  'replay-vision': REPLAY_VISION_POSTHOG_TOOLS,
  'spend-audit': SPEND_AUDIT_POSTHOG_TOOLS,
  'web-analytics': [
    'docs-search',
    'execute-sql',
    'project-get',
    'project-settings-update',
  ],
};

export function skillPosthogTools(skillId: string | null): readonly string[] {
  const prefix = Object.keys(SKILL_POSTHOG_TOOLS)
    .sort((longer, shorter) => shorter.length - longer.length)
    .find((key) => skillId === key || Boolean(skillId?.startsWith(`${key}-`)));
  return prefix ? SKILL_POSTHOG_TOOLS[prefix] : [];
}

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
  posthogTools: [],
  optionalPosthogTools: (session) => skillPosthogTools(session.skillId),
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
