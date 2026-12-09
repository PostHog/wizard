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

/** The PostHog tools that link to the connect page and list sources; none takes a credential or creates a source. */
export const WAREHOUSE_SOURCE_POSTHOG_TOOLS = [
  'external-data-sources-wizard',
  'external-data-sources-list',
  'data-warehouse-source-connect-link',
] as const;
