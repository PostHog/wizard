/** Each program's project selection rules: the projects it applies to, and why it leaves the others out. */
import { describe, expect, it } from 'vitest';
import { Integration } from '@shared/constants';
import type { Traits } from '@programs/program-contract';
import { findProgramConfig } from '../program-runner/program-registry';
import { PROGRAM_REGISTRY } from '../program-runner/program-registry';

const app = (traits: Traits = {}): Traits => ({
  projectRole: 'app',
  ...traits,
});
const NEXT = app({ framework: Integration.nextjs, webFrontend: 'yes' });
const NEXT_WITH_POSTHOG: Traits = { ...NEXT, posthogInstalled: 'yes' };
const NO_FRAMEWORK: Traits = {};
const LIBRARY: Traits = { projectRole: 'library' };

const rules = (id: string) => {
  const config = findProgramConfig(id);
  if (!config) throw new Error(`no program ${id}`);
  return {
    applies: (traits: Traits) => config.appliesTo?.(traits),
    reason: (traits: Traits) => config.exclusion?.(traits)?.reason,
    blocking: (traits: Traits) => config.exclusion?.(traits)?.blocking === true,
    config,
  };
};

describe('per-program project selection rules', () => {
  it('posthog-integration: an app with a supported framework and no PostHog', () => {
    const { applies, reason, blocking } = rules('posthog-integration');
    expect(applies(NEXT)).toBe(true);
    expect(applies(NEXT_WITH_POSTHOG)).toBe(false);
    expect(reason(NEXT_WITH_POSTHOG)).toBe('has-posthog');
    // A re-run in a project that has PostHog stays possible.
    expect(blocking(NEXT_WITH_POSTHOG)).toBe(false);
    expect(applies(NO_FRAMEWORK)).toBe(false);
    expect(reason(NO_FRAMEWORK)).toBe('unsupported-framework');
    expect(blocking(NO_FRAMEWORK)).toBe(true);
    // The shared reasons name a library.
    expect(reason(LIBRARY)).toBeUndefined();
  });

  it.each(['error-tracking', 'feature-flags'])(
    '%s: an app with a framework the flow has a variant for, with or without PostHog',
    (id) => {
      const { applies, reason, blocking } = rules(id);
      const kmp = app({ framework: Integration.kmp });
      expect(applies(NEXT)).toBe(true);
      expect(applies(NEXT_WITH_POSTHOG)).toBe(true);
      expect(applies(kmp)).toBe(false);
      expect(reason(kmp)).toBe('unsupported-platform');
      expect(blocking(kmp)).toBe(true);
      expect(reason(NO_FRAMEWORK)).toBe('unsupported-framework');
    },
  );

  it.each(['support', 'replay-vision'])(
    '%s: an app on a platform the product runs on',
    (id) => {
      const { applies, reason, config } = rules(id);
      const go = app({ framework: Integration.go });
      expect(applies(NEXT)).toBe(true);
      expect(applies(go)).toBe(false);
      expect(config.exclusion?.(go)).toMatchObject({
        reason: 'unsupported-platform',
        blocking: true,
        detected: Integration.go,
        help: { message: expect.stringContaining('Nothing to set up') },
      });
      expect(reason(NO_FRAMEWORK)).toBe('unsupported-framework');
      expect(reason(LIBRARY)).toBeUndefined();
    },
  );

  it('source maps: an app that has PostHog or is getting it', () => {
    const { applies, reason } = rules('error-tracking-upload-source-maps');
    expect(applies(NEXT_WITH_POSTHOG)).toBe(true);
    // Not known yet counts: an integration in the same run installs it.
    expect(applies(app())).toBe(true);
    expect(applies(app({ posthogInstalled: 'no' }))).toBe(false);
    expect(reason(app({ posthogInstalled: 'no' }))).toBe('needs-posthog');
    expect(applies(LIBRARY)).toBe(false);
  });

  it.each(['self-driving', 'metrics'])('%s: any app', (id) => {
    const { applies } = rules(id);
    expect(applies(app())).toBe(true);
    expect(applies(LIBRARY)).toBe(false);
    expect(applies(NO_FRAMEWORK)).toBe(false);
  });

  it('web-analytics-doctor: an app with a web frontend and PostHog', () => {
    const { applies, reason } = rules('web-analytics-doctor');
    expect(applies(NEXT_WITH_POSTHOG)).toBe(true);
    expect(applies(NEXT)).toBe(false);
    expect(reason(NEXT)).toBe('needs-posthog');
    const server = app({ posthogInstalled: 'yes' });
    expect(applies(server)).toBe(false);
    expect(reason(server)).toBe('no-web-frontend');
  });

  it('revenue-analytics: a project with PostHog and a Stripe SDK, starting where Stripe is', () => {
    const { applies, reason, config } = rules('revenue-analytics-setup');
    const stripe: Traits = { ...NEXT_WITH_POSTHOG, installedSdks: ['stripe'] };
    expect(applies(stripe)).toBe(true);
    expect(applies(NEXT_WITH_POSTHOG)).toBe(false);
    expect(reason(NEXT_WITH_POSTHOG)).toBe('needs-stripe');
    expect(reason({ ...NEXT, installedSdks: ['stripe'] })).toBe(
      'needs-posthog',
    );
    expect(
      config.defaultProject?.([
        { path: 'apps/billing', traits: stripe },
        { path: 'apps/web', traits: stripe },
      ]),
    ).toBe('apps/billing');
  });

  it('ai-observability: a project that calls an LLM API', () => {
    const { applies, reason } = rules('ai-observability');
    expect(applies({ callsLlmApi: 'yes' })).toBe(true);
    expect(applies({ callsLlmApi: 'no' })).toBe(false);
    expect(applies(NEXT)).toBe(false);
    expect(reason(NEXT)).toBe('no-llm-calls');
  });

  it('transactional-email: a project with an email provider, starting in it', () => {
    const { applies, reason, config } = rules('transactional-email');
    const email: Traits = { emailProviders: ['resend'] };
    expect(applies(email)).toBe(true);
    expect(applies(NEXT)).toBe(false);
    expect(reason(NEXT)).toBe('no-email-provider');
    expect(config.defaultProject?.([{ path: 'apps/api', traits: email }])).toBe(
      'apps/api',
    );
  });

  it('migration: a project with another analytics SDK', () => {
    const { applies, reason } = rules('migration');
    expect(applies({ installedSdks: ['amplitude'] })).toBe(true);
    expect(applies({ installedSdks: ['stripe'] })).toBe(false);
    expect(reason(NEXT)).toBe('no-analytics-sdk');
  });

  it.each(['audit', 'agent-skill'])('%s: a project with PostHog', (id) => {
    const { applies, reason, blocking } = rules(id);
    expect(applies(NEXT_WITH_POSTHOG)).toBe(true);
    expect(applies(NEXT)).toBe(false);
    expect(reason(NEXT)).toBe('needs-posthog');
    // Static detection can miss an SDK, so the project a run started in stays a choice.
    expect(blocking(NEXT)).toBe(false);
  });

  it.each(['warehouse-source', 'warehouse-destination', 'spend-audit'])(
    '%s works on the whole repo and picks no project',
    (id) => {
      expect(rules(id).config.appliesTo).toBeUndefined();
    },
  );

  it('gives every reason in the form the run row and the error line take', () => {
    const samples: Traits[] = [
      NO_FRAMEWORK,
      LIBRARY,
      NEXT,
      NEXT_WITH_POSTHOG,
      app({ framework: Integration.kmp }),
      app({ framework: Integration.go }),
      app({ posthogInstalled: 'no' }),
    ];
    for (const config of PROGRAM_REGISTRY) {
      for (const traits of samples) {
        const exclusion = config.exclusion?.(traits);
        if (!exclusion) continue;
        expect(exclusion.reason, config.id).toMatch(
          /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
        );
        expect(exclusion.reason.length, config.id).toBeLessThanOrEqual(50);
        expect(exclusion.label, config.id).not.toBe('');
      }
      // A program with reasons of its own says which projects it applies to.
      if (config.exclusion) expect(config.appliesTo, config.id).toBeDefined();
    }
  });
});
