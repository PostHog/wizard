/**
 * The integration run's token must cover the warehouse task it can carry:
 * source creation 403s without the external-data-source pair, on a consent
 * the user already granted.
 */
import { getOAuthScopesForProgram } from '../program-registry';

describe('posthog-integration scopes', () => {
  it('includes the warehouse pair for the orchestrator warehouse task', () => {
    const scopes = getOAuthScopesForProgram('posthog-integration');
    expect(scopes).toContain('external_data_source:read');
    expect(scopes).toContain('external_data_source:write');
  });

  it('covers the web analytics conversion goal action', () => {
    const scopes = getOAuthScopesForProgram('posthog-integration');
    expect(scopes).toContain('action:read');
    expect(scopes).toContain('action:write');
  });

  // project:write can delete the project, so the run never asks for it.
  it('never asks for project:write', () => {
    expect(getOAuthScopesForProgram('posthog-integration')).not.toContain(
      'project:write',
    );
  });

  // The Slack step left the integration flow, and nothing else in the run reads integrations.
  it('no longer asks for integration:read', () => {
    expect(getOAuthScopesForProgram('posthog-integration')).not.toContain(
      'integration:read',
    );
  });
});

/**
 * Run 69afc6f8 requested only the base set, so the PostHog MCP served a
 * catalog without the scanner tools: every scanner task took its "tool
 * unknown" skip path and the run reported success having created nothing.
 */
describe('replay-vision scopes', () => {
  it('covers scanner create/list', () => {
    const scopes = getOAuthScopesForProgram('replay-vision');
    expect(scopes).toContain('replay_scanner:read');
    expect(scopes).toContain('replay_scanner:write');
  });

  it('pairs session_recording:read with the scanner scopes', () => {
    expect(getOAuthScopesForProgram('replay-vision')).toContain(
      'session_recording:read',
    );
  });

  it('can turn on session replay server-side', () => {
    expect(getOAuthScopesForProgram('replay-vision')).toContain(
      'product_enablement:write',
    );
  });
});

/** Error tracking relies on SDK autocapture and never changes team settings. */
describe('error-tracking scopes', () => {
  it('does not request product enablement', () => {
    expect(getOAuthScopesForProgram('error-tracking')).not.toContain(
      'product_enablement:write',
    );
  });
});

/** The Live Data step's error-tracking call 403s without it, and the step then skips its whole sweep. */
describe('audit scopes', () => {
  it('can read error tracking recommendations', () => {
    expect(getOAuthScopesForProgram('audit')).toContain('error_tracking:read');
  });

  // The spend audit reads flags, recordings and exceptions to size savings, and
  // never billing: the product prices the volumes it reports.
  it('gives the spend audit its read scopes and no billing scope', () => {
    const scopes = getOAuthScopesForProgram('spend-audit');
    expect(scopes).toContain('feature_flag:read');
    expect(scopes).toContain('session_recording:read');
    expect(scopes).toContain('error_tracking:read');
    expect(scopes).not.toContain('feature_flag:write');
    expect(scopes.some((scope) => scope.startsWith('billing'))).toBe(false);
  });
});

/** A program's additions reach its own login, sign-up included, and no one else's. */
describe('scope additions', () => {
  it('keeps other programs on the unmodified base', () => {
    expect(getOAuthScopesForProgram(null)).not.toContain(
      'replay_scanner:write',
    );
    expect(getOAuthScopesForProgram('metrics')).not.toContain(
      'replay_scanner:write',
    );
  });
});
