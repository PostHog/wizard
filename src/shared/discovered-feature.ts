/** Features discovered by the feature-discovery subagent */
export enum DiscoveredFeature {
  Stripe = 'stripe',
  LLM = 'llm',
  /** A server hook that sees every request: a Cloudflare Workers project or root middleware. */
  HttpLog = 'http_log',
}
