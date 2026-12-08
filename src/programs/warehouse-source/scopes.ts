// PostHog's connect page takes the credentials and creates the source, so no tool here takes a credential or creates one.
export const WAREHOUSE_SOURCE_POSTHOG_TOOLS = [
  'external-data-sources-wizard',
  'external-data-sources-list',
  'data-warehouse-source-connect-link',
] as const;
