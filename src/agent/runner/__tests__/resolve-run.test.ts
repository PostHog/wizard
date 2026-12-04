/** The `switchboard resolved` event a run records, over the real resolvers. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  GPT5_6_SOL_MODEL,
  Harness,
  Sequence,
  WIZARD_GATEWAY_ALLOWLIST_FLAG_KEY,
  WIZARD_MODEL_OVERRIDES_FLAG_KEY,
} from '@shared/constants';
import { analytics } from '@utils/analytics';
import { resolveRunConfig } from '@agent/runner/switchboard/resolve-run';
import type { ProgramBinding } from '@agent/runner/switchboard';
import type { RunConfig } from '@agent/runner/shared/types';

/** The gateway allowlist an override is checked against: without it, a payload is set aside. */
const ALLOWLIST = {
  models: ['gpt-6.2-sol', 'gpt-6.1-terra'],
  efforts: ['none', 'low', 'medium', 'high'],
  programs: ['posthog-integration'],
};

vi.mock('@utils/analytics');

const config = (
  binding: ProgramBinding,
  more: Partial<RunConfig> = {},
): RunConfig => ({
  programId: 'posthog-integration',
  run: { integrationLabel: 'nextjs' } as RunConfig['run'],
  composed: false,
  routing: { binding },
  skillsBaseUrl: 'https://skills.test',
  wizardFlags: {},
  wizardFlagPayloads: {},
  ...more,
});

const recorded = () =>
  vi
    .mocked(analytics.wizardCapture)
    .mock.calls.find(([event]) => event === 'switchboard resolved')?.[1];

describe('the switchboard resolved event', () => {
  beforeEach(() => vi.resetAllMocks());

  it('reports an orchestrator binding as the source of every axis, with the model and effort chosen per task', () => {
    resolveRunConfig(
      config({
        sequence: Sequence.orchestrator,
        harness: Harness.pi,
        model: GPT5_6_SOL_MODEL,
        thinkingLevel: 'medium',
      }),
    );

    expect(recorded()).toStrictEqual({
      program: 'posthog-integration',
      cli_harness: undefined,
      cli_sequence: undefined,
      cli_model: undefined,
      harness_source: 'binding',
      model_source: 'per-task',
      effort_source: 'per-task',
      model_overrides_variant: undefined,
      sequence_source: 'binding',
      harness: Harness.pi,
      model: 'chosen-per-task',
      thinking_level: 'medium',
      sequence: Sequence.orchestrator,
    });
  });

  it('reports a linear binding with its own model', () => {
    resolveRunConfig(
      config({
        sequence: Sequence.linear,
        harness: Harness.pi,
        model: GPT5_6_SOL_MODEL,
      }),
    );

    expect(recorded()).toMatchObject({
      model: GPT5_6_SOL_MODEL,
      model_source: 'binding',
      sequence: Sequence.linear,
      sequence_source: 'binding',
    });
  });

  it('names the model-overrides variant and the source it decided', () => {
    resolveRunConfig(
      config(
        { sequence: Sequence.linear, harness: Harness.pi },
        {
          wizardFlags: { [WIZARD_MODEL_OVERRIDES_FLAG_KEY]: 'gpt-6-2-sol' },
          wizardFlagPayloads: {
            [WIZARD_MODEL_OVERRIDES_FLAG_KEY]: {
              default: { model: 'openai/gpt-6.2-sol' },
            },
            [WIZARD_GATEWAY_ALLOWLIST_FLAG_KEY]: ALLOWLIST,
          },
        },
      ),
    );

    expect(recorded()).toMatchObject({
      model: 'openai/gpt-6.2-sol',
      model_source: 'flag',
      effort_source: 'builtin',
      model_overrides_variant: 'gpt-6-2-sol',
    });
  });
});

describe('rejected model overrides', () => {
  beforeEach(() => vi.resetAllMocks());

  const rejections = () =>
    vi
      .mocked(analytics.wizardCapture)
      .mock.calls.filter(([event]) => event === 'model override rejected')
      .map(([, props]) => props);
  const flagged = (composed: boolean) =>
    config(
      { sequence: Sequence.linear, harness: Harness.pi },
      {
        composed,
        wizardFlags: { [WIZARD_MODEL_OVERRIDES_FLAG_KEY]: 'variant-b' },
        wizardFlagPayloads: {
          [WIZARD_MODEL_OVERRIDES_FLAG_KEY]: {
            default: { model: 'gpt-6-1-terra', effort: 'medium' },
          },
          [WIZARD_GATEWAY_ALLOWLIST_FLAG_KEY]: ALLOWLIST,
        },
      },
    );

  it('reports the dropped entries in one event per run', () => {
    resolveRunConfig(flagged(false));

    expect(rejections()).toEqual([
      {
        variant: 'variant-b',
        rejected_count: 1,
        reasons: { 'unknown model': 1 },
        sample: [{ scope: 'default.model', reason: 'unknown model' }],
      },
    ]);
  });

  it('reports the task entries of a linear run, which has no tasks to apply them to', () => {
    resolveRunConfig(
      config(
        { sequence: Sequence.linear, harness: Harness.pi },
        {
          wizardFlags: { [WIZARD_MODEL_OVERRIDES_FLAG_KEY]: 'variant-b' },
          wizardFlagPayloads: {
            [WIZARD_MODEL_OVERRIDES_FLAG_KEY]: {
              programs: {
                'posthog-integration': {
                  tasks: { install: { model: 'openai/gpt-6.2-sol' } },
                },
              },
            },
            [WIZARD_GATEWAY_ALLOWLIST_FLAG_KEY]: ALLOWLIST,
          },
        },
      ),
    );

    expect(rejections()).toEqual([
      {
        variant: 'variant-b',
        rejected_count: 1,
        reasons: { 'unknown task': 1 },
        sample: [
          {
            scope: 'programs.posthog-integration.tasks.install',
            reason: 'unknown task',
          },
        ],
      },
    ]);
  });

  it('leaves the report to the parent of a composed sub-run', () => {
    resolveRunConfig(flagged(true));

    expect(rejections()).toEqual([]);
  });
});
