/**
 * Cost-attribution contract for the MCP tutorial.
 *
 * The gateway builds each `$ai_generation`'s `program_id` from the
 * `X-PostHog-Properties` header on the request. The tutorial shipped without
 * it, so every generation it produced landed in the unattributed bucket. These
 * tests pin the tags so that can't silently return.
 */

import { buildTutorialRunTags } from '@agent/mcp-prompt-streaming';
import { analytics } from '@utils/analytics';

describe('buildTutorialRunTags', () => {
  it('tags the run with the program its spend belongs to', () => {
    expect(buildTutorialRunTags({ programId: 'mcp-tutorial' })).toMatchObject({
      program_id: 'mcp-tutorial',
      run_id: analytics.runId,
      build: analytics.build,
    });
  });

  it('falls back to the program for integration rather than emitting an empty axis', () => {
    // The tutorial runs against a PostHog project, not a codebase, so there's
    // usually no detected framework to report.
    expect(buildTutorialRunTags({ programId: 'mcp-tutorial' })).toMatchObject({
      integration: 'mcp-tutorial',
    });
  });

  it('keeps a detected integration when the session has one', () => {
    expect(
      buildTutorialRunTags({
        programId: 'mcp-tutorial',
        integration: 'nextjs',
      }),
    ).toMatchObject({ integration: 'nextjs' });
  });

  it('returns no tags at all when the caller supplies no program', () => {
    // Explicitly tagless beats a half-populated bag that looks attributed.
    expect(buildTutorialRunTags({})).toEqual({});
  });
});
