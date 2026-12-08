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
