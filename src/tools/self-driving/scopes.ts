/**
 * Extra scopes the quick setup needs on top of `WIZARD_OAUTH_SCOPES`:
 *   • inbox:read / signal_scout:read — read the setup plan.
 *   • inbox:write / signal_scout:write / llm_skill:write — apply it: turn on
 *     sources and scouts, and create the picked custom scouts.
 *   • task:write — apply it with automatic draft PRs on.
 *   • integration:read — poll for the GitHub App install.
 *
 * All are public scope objects, inside the wizard OAuth app's `@default`
 * ceiling. See README → "OAuth app scope ceiling".
 */
export const SELF_DRIVING_SCOPE_ADDITIONS = [
  'inbox:read',
  'inbox:write',
  'signal_scout:read',
  'signal_scout:write',
  'llm_skill:write',
  'task:write',
  'integration:read',
] as const;

/** Opening draft PRs automatically needs this; the rest of the setup does not. */
export const AUTOMATIC_PRS_SCOPE = 'task:write';

/** The GitHub step polls for the App install with this. */
export const GITHUB_POLL_SCOPE = 'integration:read';

// Each `:write` covers its `:read`, so an unticked read scope alone stops nothing.
const REQUIRED_SCOPES: readonly string[] = [
  'inbox:write',
  'signal_scout:write',
  'llm_skill:write',
];

/** The declined scopes without which no part of the setup can be saved. */
export function missingRequiredScopes(
  missingScopes: readonly string[] = [],
): string[] {
  return missingScopes.filter((scope) => REQUIRED_SCOPES.includes(scope));
}
