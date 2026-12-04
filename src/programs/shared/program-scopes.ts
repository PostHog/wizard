/**
 * Scope additions more than one program asks for. A program widens the base
 * set with its config's `oauthScopeAdditions`, merged by `withScopeAdditions`
 * (`@shared/oauth-scopes`); `getOAuthScopesForProgram` in
 * `program-registry.ts` looks a program's additions up. A program's own
 * additions live in its folder.
 */

/**
 * Extra scopes the warehouse-source program needs on top of
 * `WIZARD_OAUTH_SCOPES`. The agent creates data warehouse sources directly
 * (`external-data-sources-create`) and lists what's connected
 * (`external-data-sources-list`) to verify the result. Both are already within
 * the wizard OAuth app's scope ceiling — the self-driving program requests the
 * same pair.
 */
export const WAREHOUSE_SOURCE_SCOPE_ADDITIONS = [
  'external_data_source:read',
  'external_data_source:write',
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
