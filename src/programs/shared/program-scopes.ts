/**
 * Scope additions more than one program asks for. A program widens the base
 * set with its config's `oauthScopeAdditions`, merged by `withScopeAdditions`
 * (`@shared/oauth-scopes`); `getOAuthScopesForProgram` in
 * `program-registry.ts` looks a program's additions up. A program's own
 * additions live in its folder.
 */

/** Extra scopes for creating and listing data warehouse sources, within the wizard OAuth app's scope ceiling. */
export const WAREHOUSE_SOURCE_SCOPE_ADDITIONS = [
  'external_data_source:read',
  'external_data_source:write',
] as const;

/** The PostHog tools that describe source types and list sources; none takes a credential, creates a source or returns a connect link. */
export const WAREHOUSE_SOURCE_POSTHOG_TOOLS = [
  'external-data-sources-wizard',
  'external-data-sources-list',
] as const;

// The only PostHog MCP tools the agent may call; no batch export update or delete.
export const WAREHOUSE_DESTINATION_POSTHOG_TOOLS = [
  'batch-exports-list',
  'batch-export-get',
  'batch-export-create',
  'external-data-destinations-connect-link',
  'external-data-destinations-connect-link-status',
  'external-data-destinations-create',
  'external-data-destinations-add-sources',
  'external-data-sources-list',
] as const;

export const REPLAY_VISION_POSTHOG_TOOLS = [
  'execute-sql',
  'products-enable',
  'project-get',
  'skill-get',
  'vision-quota-get',
  'vision-scanners-create',
  'vision-scanners-estimate',
  'vision-scanners-get',
  'vision-scanners-list',
  'vision-scanners-update',
] as const;

/**
 * Asked only when the user chose to describe their tables from the code.
 * `wizard warehouse` then sends catalog hints with
 * `external-data-sources-catalog-hints-create`, which also needs the public
 * `warehouse_table:write`, because PostHog applies the hints as table
 * descriptions. It sends the joins it finds with
 * `data-catalog-join-candidates-create`, which needs `data_catalog:write`.
 * The default integration flow sends neither, so it asks for neither scope.
 */
export const CATALOG_HINTS_SCOPE_ADDITIONS = [
  'warehouse_table:write',
  'data_catalog:write',
] as const;

export const SPEND_AUDIT_POSTHOG_TOOLS = [
  'dashboard-create',
  'execute-sql',
  'experiment-list',
  'feature-flag-get-all',
  'groups-types-list',
  'heatmaps-list',
  'insight-create',
  'insights-list',
  'notebooks-add-cell',
  'notebooks-create',
  'notebooks-create-markdown',
  'notebooks-partial-update',
  'project-get',
  'query-session-recordings-list',
  'read-data-schema',
] as const;

export const AUDIT_POSTHOG_TOOLS = [
  'error-tracking-recommendations-list',
  'health-issues-get',
  'health-issues-list',
  'notebooks-add-cell',
  'notebooks-create-markdown',
  'notebooks-get',
] as const;

export const MCP_ANALYTICS_POSTHOG_TOOLS = [
  'project-get',
  'projects-get',
] as const;

export const SESSION_REPLAY_POSTHOG_TOOLS = [
  'execute-sql',
  'products-enable',
  'project-get',
  'vision-scanners-estimate',
] as const;

export const TRANSACTIONAL_EMAIL_POSTHOG_TOOLS = [
  'integrations-email-create',
  'integrations-email-status-retrieve',
  'integrations-email-verify-create',
  'integrations-list',
  'media-images-list',
  'message-categories-list',
  'workflows-make-email-template-transactional-execute',
  'workflows-make-email-template-transactional-prepare',
  'workflows-reputation-get',
  'workflows-sending-rules-get',
  'workflows-sending-rules-update',
] as const;
