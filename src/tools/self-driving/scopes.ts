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
