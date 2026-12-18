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

/** Prefixes of the PostHog tools that reach warehouse sources and tables, which the install's login can create. */
export const WAREHOUSE_POSTHOG_TOOL_PREFIXES = [
  'external-data-',
  'data-warehouse-',
  'warehouse-',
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
