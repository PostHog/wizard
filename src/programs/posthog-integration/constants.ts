/**
 * Leaf-level constants for the posthog-integration program. The event plan's
 * name lives in `@shared/constants` so infrastructure (the scanner's allowlist)
 * can name it without importing this program.
 */

export { EVENT_PLAN_FILE } from '@shared/constants';

// Each takes a raw credential in a tool argument, so the agent may call none of them.
export const RAW_CREDENTIAL_SOURCE_TOOLS = [
  'external-data-sources-create',
  'external-data-sources-db-schema',
  'data-warehouse-source-setup',
  'external-data-sources-check-cdc-prerequisites-create',
  'external-data-sources-partial-update',
  'external-data-sources-update-webhook-inputs-create',
] as const;
