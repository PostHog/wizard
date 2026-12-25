export {
  PROJECT_MANIFESTS,
  coerceAgenticReport,
  detectProjectsWithAgent,
  type AgenticDetectionReport,
  type DetectEvent,
  type DetectProgress,
  type DetectTarget,
} from './agentic';
export {
  detectCloudflareTarget,
  fetchCloudflareReference,
} from './cloudflare-detection';
export { gatherFrameworkContext } from './context';
export { noteDetectedFramework } from './detected-framework';
export { detectFramework } from './framework';
export {
  detectMcpServer,
  detectPostHogIntegration,
  noteDiscoveredWarehouseSources,
  reportWarehouseSourcesDetected,
} from './integration';
export {
  POSTHOG_SDKS,
  STRIPE_SDKS,
  findPackageJsons,
  type PackageMatch,
} from './package-scanning';
