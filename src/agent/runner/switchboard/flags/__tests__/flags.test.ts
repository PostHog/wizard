/** The flag truth table: every wizard flag combination → the full four-axis binding, pinned literally, plus the model-override payload, its resolution order, isolation and the no-flag-reads-outside-flags/ seam scan. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import * as constants from '@shared/constants';
import {
  DEFAULT_AGENT_MODEL,
  DEFAULT_RUN_EFFORT,
  DEFAULT_RUN_MODEL,
  HAIKU_MODEL,
  GPT5_6_LUNA_MODEL,
  GPT5_6_SOL_MODEL,
  GPT5_6_TERRA_MODEL,
  Harness,
  Sequence,
  WIZARD_GATEWAY_ALLOWLIST_FLAG_KEY,
  WIZARD_MODEL_OVERRIDES_FLAG_KEY,
} from '@shared/constants';
import { analytics } from '@utils/analytics';
import {
  DEFAULT_BINDING,
  resolveBinding,
  type ProgramBinding,
  type SwitchboardCtx,
} from '@agent/runner/switchboard';
import {
  parseModelOverrides,
  readGatewayAllowlist,
  readModelOverrides,
  reportRejectedOverrides,
  unknownTaskOverrides,
  type ModelOverrides,
} from '@agent/runner/switchboard/flags';
import {
  resolveModel,
  type ModelInputs,
} from '@agent/runner/switchboard/model-resolution';
import { runBindingCases } from './binding-cases.no-jest';

vi.mock('@utils/analytics');

const MO = WIZARD_MODEL_OVERRIDES_FLAG_KEY;
const GA = WIZARD_GATEWAY_ALLOWLIST_FLAG_KEY;
// The live allowlist's shape, as PostHog serves it: a JSON string, models in the mint's spelling.
const GATEWAY = JSON.stringify({
  models: [
    'claude-sonnet-5',
    'claude-sonnet-5-5',
    'gpt-5.6-luna',
    'gpt-5.6-sol',
    'gpt-5.6-terra',
    'gpt-6.1-terra',
    'gpt-6.2-sol',
  ],
  efforts: ['none', 'minimal', 'low', 'medium', 'high'],
  programs: [
    'posthog-integration',
    'audit',
    'ai-observability',
    'metrics',
    'self-driving',
  ],
});
const SONNET_5_5 = 'claude-sonnet-5-5';
const SOL_6_2 = 'openai/gpt-6.2-sol';

const LINEAR_DEFAULT = {
  sequence: Sequence.linear,
  harness: Harness.pi,
  model: DEFAULT_RUN_MODEL,
  thinkingLevel: DEFAULT_RUN_EFFORT,
} as const;
const BUILTIN_TRACE = { model: 'builtin', effort: 'builtin' } as const;

// Older wizards still read the self-driving route flag; this one routes nothing from it.
describe('the retired self-driving route flag', () => {
  runBindingCases([
    {
      name: 'routes nothing, even a sequence-only payload for a program with no flow',
      ctx: {
        program: 'self-driving',
        flags: { 'wizard-self-driving-use-pi-harness': 'true' },
        flagPayloads: {
          'wizard-self-driving-use-pi-harness': {
            harness: 'anthropic',
            sequence: 'orchestrator',
          },
        },
      },
      binding: LINEAR_DEFAULT,
      trace: { harness: 'binding', sequence: 'binding', ...BUILTIN_TRACE },
    },
  ]);
});

describe('wizard-model-overrides payload', () => {
  it('parses every scope, keeping fields as given', () => {
    expect(
      parseModelOverrides({
        default: { model: SOL_6_2 },
        programs: {
          'posthog-integration': {
            model: SONNET_5_5,
            tasks: { review: { effort: 'high' } },
          },
        },
      }),
    ).toEqual({
      default: { model: SOL_6_2 },
      programs: {
        'posthog-integration': {
          model: SONNET_5_5,
          tasks: { review: { effort: 'high' } },
        },
      },
      rejected: [],
    });
  });

  it('parses a JSON-string payload the same', () => {
    expect(
      parseModelOverrides(JSON.stringify({ default: { effort: 'low' } })),
    ).toEqual({ default: { effort: 'low' }, programs: {}, rejected: [] });
  });

  it("drops each bad entry, with its scope's model and effort, and keeps the rest", () => {
    const parsed = parseModelOverrides({
      default: { model: 'gpt-6-1-terra', effort: 'medium' },
      programs: {
        'error-tracking': { effort: 'banana', tasks: { report: 'luna' } },
        'Bad Id': { model: SOL_6_2 },
        metrics: { model: SOL_6_2, colour: 'red' },
      },
      extra: true,
    });
    // A scope with a rejected field applies nothing, so its valid sibling field goes too.
    expect(parsed.default).toEqual({});
    expect(parsed.programs).toEqual({
      'error-tracking': { tasks: {} },
      metrics: { tasks: {} },
    });
    expect(parsed.rejected).toEqual([
      { scope: 'default.model', reason: 'unknown model' },
      { scope: 'programs.error-tracking.effort', reason: 'unknown effort' },
      {
        scope: 'programs.error-tracking.tasks.report',
        reason: 'not an object',
      },
      { scope: 'programs.Bad Id', reason: 'bad program id' },
      { scope: 'programs.metrics.colour', reason: 'unknown key' },
      { scope: 'extra', reason: 'unknown key' },
    ]);
  });

  it.each([
    ['garbage string', '{not json'],
    ['array', [1, 2]],
    ['number', 3],
  ])('%s → nothing set, one rejection', (_name, payload) => {
    expect(parseModelOverrides(payload)).toEqual({
      programs: {},
      rejected: [{ scope: 'payload', reason: 'not an object' }],
    });
  });

  it.each([
    ['xhigh', 'unsupported effort'],
    ['off', 'unsupported effort'],
    ['banana', 'unknown effort'],
  ])('rejects the effort %s as %s', (effort, reason) => {
    expect(parseModelOverrides({ default: { effort } })).toEqual({
      default: {},
      programs: {},
      rejected: [{ scope: 'default.effort', reason }],
    });
  });

  it("keeps a program entry's tasks when its own fields are rejected", () => {
    expect(
      parseModelOverrides({
        programs: {
          metrics: {
            model: SOL_6_2,
            effort: 'xhigh',
            tasks: { report: { effort: 'low' } },
          },
        },
      }).programs,
    ).toEqual({ metrics: { tasks: { report: { effort: 'low' } } } });
  });

  it("drops a program's own model and effort when its tasks map is malformed", () => {
    const parsed = parseModelOverrides({
      programs: { metrics: { model: SOL_6_2, effort: 'low', tasks: [] } },
    });
    expect(parsed.programs).toEqual({ metrics: { tasks: {} } });
    expect(parsed.rejected).toEqual([
      { scope: 'programs.metrics.tasks', reason: 'not an object' },
    ]);
  });

  it('reads nothing when the flag is off, absent or false', () => {
    const payloads = { [MO]: { default: { model: SOL_6_2 } } };
    expect(readModelOverrides({}, payloads)).toEqual({
      programs: {},
      rejected: [],
    });
    expect(readModelOverrides({ [MO]: 'false' }, payloads).default).toBe(
      undefined,
    );
  });

  it('records the variant, and a variant with no payload sets nothing', () => {
    expect(readModelOverrides({ [MO]: 'control' }, {})).toEqual({
      variant: 'control',
      programs: {},
      rejected: [],
    });
    expect(
      readModelOverrides(
        { [MO]: 'gpt-6-2-sol' },
        { [MO]: { default: { model: SOL_6_2 } }, [GA]: GATEWAY },
      ),
    ).toMatchObject({ variant: 'gpt-6-2-sol', default: { model: SOL_6_2 } });
  });

  it('reports task entries that name no task in the flow', () => {
    const overrides = parseModelOverrides({
      programs: {
        'posthog-integration': {
          tasks: { review: { effort: 'high' }, reveiw: { effort: 'high' } },
        },
      },
    }) as ModelOverrides;
    expect(
      unknownTaskOverrides(overrides, 'posthog-integration', ['review']),
    ).toEqual([
      {
        scope: 'programs.posthog-integration.tasks.reveiw',
        reason: 'unknown task',
      },
    ]);
  });
});

describe('the gateway allowlist', () => {
  // As PostHog serves it: a JSON string, models in the mint's spelling.
  const ALLOWLIST = JSON.stringify({
    models: ['gpt-6.2-sol', 'claude-sonnet-5-5'],
    efforts: ['none', 'low', 'medium'],
    programs: ['posthog-integration', 'metrics'],
  });
  const read = (payload: unknown) =>
    readModelOverrides(
      { [MO]: 'variant-b' },
      { [MO]: payload, [GA]: ALLOWLIST },
    );

  it('rejects a model, effort or program the gateway does not admit', () => {
    const parsed = read({
      default: { model: 'openai/gpt-7-sol' },
      programs: {
        metrics: { effort: 'high' },
        posthog_integration: { model: SONNET_5_5 },
      },
    });
    expect(parsed.default).toEqual({});
    expect(parsed.programs).toEqual({ metrics: { tasks: {} } });
    expect(parsed.rejected).toEqual([
      { scope: 'default.model', reason: 'not in gateway allowlist' },
      { scope: 'programs.metrics.effort', reason: 'not in gateway allowlist' },
      { scope: 'programs.posthog_integration', reason: 'unknown program' },
    ]);
  });

  it("matches models in the mint's spelling, with no openai/ prefix", () => {
    expect(
      read({ default: { model: SOL_6_2, effort: 'low' } }).default,
    ).toEqual({ model: SOL_6_2, effort: 'low' });
  });

  it.each([
    ['missing', undefined],
    ['not JSON', '{nope'],
    [
      'missing a list',
      JSON.stringify({ models: ['gpt-6.2-sol'], efforts: [] }),
    ],
    [
      'holding a non-string',
      JSON.stringify({ models: [1], efforts: [], programs: [] }),
    ],
  ])(
    'sets the payload aside, and says why, when the allowlist is %s',
    (_name, allowlist) => {
      expect(readGatewayAllowlist({ [GA]: allowlist })).toBeUndefined();
      expect(
        readModelOverrides(
          { [MO]: 'variant-b' },
          { [MO]: { default: { model: SOL_6_2 } }, [GA]: allowlist },
        ),
      ).toEqual({
        variant: 'variant-b',
        programs: {},
        rejected: [
          { scope: 'payload', reason: 'gateway allowlist unreadable' },
        ],
      });
    },
  );
});

describe('reporting rejected overrides', () => {
  beforeEach(() => vi.mocked(analytics.wizardCapture).mockClear());

  it('sends one event per run with the count, the reasons and a capped sample', () => {
    const rejected = Array.from({ length: 12 }, (_, i) => ({
      scope: i === 0 ? `x${'y'.repeat(100)}` : `k${i}`,
      reason: i % 2 ? 'unknown key' : 'unknown model',
    }));
    reportRejectedOverrides('variant-b', rejected);
    const calls = vi.mocked(analytics.wizardCapture).mock.calls;
    expect(calls).toHaveLength(1);
    const [event, props] = calls[0] as [string, Record<string, unknown>];
    const sample = props.sample as { scope: string }[];
    expect(event).toBe('model override rejected');
    expect(props).toMatchObject({
      variant: 'variant-b',
      rejected_count: 12,
      reasons: { 'unknown key': 6, 'unknown model': 6 },
    });
    expect(sample).toHaveLength(10);
    expect(sample[0].scope).toHaveLength(80);
  });

  it('sends nothing when nothing was rejected', () => {
    reportRejectedOverrides('variant-b', []);
    expect(analytics.wizardCapture).not.toHaveBeenCalled();
  });
});

describe('model resolution order', () => {
  const P = 'posthog-integration';
  const overrides = (doc: unknown): ModelOverrides =>
    parseModelOverrides(doc) as ModelOverrides;
  const inputs = (more: Partial<ModelInputs> = {}): ModelInputs => ({
    task: 'review',
    harness: Harness.pi,
    ...more,
  });
  // Every step sets a different model; dropping steps from the top shows each one wins over the rest.
  const FULL = {
    flagTask: { programs: { [P]: { tasks: { review: { model: SOL_6_2 } } } } },
    node: { model: GPT5_6_TERRA_MODEL },
    flagProgram: { programs: { [P]: { model: SONNET_5_5 } } },
    binding: { model: GPT5_6_LUNA_MODEL },
    flagDefault: { default: { model: 'openai/gpt-6.1-terra' } },
  };

  it.each([
    ['the flag task entry', { ...FULL }, SOL_6_2, 'flag'],
    ['the DAG node', { ...FULL, flagTask: {} }, GPT5_6_TERRA_MODEL, 'dag'],
    [
      'the flag program entry',
      { ...FULL, flagTask: {}, node: {} },
      SONNET_5_5,
      'flag',
    ],
    [
      'the binding',
      { ...FULL, flagTask: {}, node: {}, flagProgram: {} },
      GPT5_6_LUNA_MODEL,
      'binding',
    ],
    [
      'the flag default',
      { ...FULL, flagTask: {}, node: {}, flagProgram: {}, binding: {} },
      'openai/gpt-6.1-terra',
      'flag',
    ],
    [
      'the built-in default',
      {
        flagTask: {},
        node: {},
        flagProgram: {},
        binding: {},
        flagDefault: {},
      },
      DEFAULT_RUN_MODEL,
      'builtin',
    ],
  ])(
    'with everything above it unset, %s decides the model',
    (_name, steps, model, source) => {
      const flagTasks =
        (steps.flagTask as typeof FULL.flagTask).programs?.[P]?.tasks ?? {};
      const resolved = resolveModel(
        overrides({
          ...steps.flagDefault,
          programs: {
            [P]: {
              ...(steps.flagProgram as typeof FULL.flagProgram).programs?.[P],
              tasks: flagTasks,
            },
          },
        }),
        P,
        steps.binding,
        inputs({ node: steps.node }),
      );
      expect([resolved.model, resolved.modelSource]).toEqual([model, source]);
    },
  );

  it('resolves model and effort separately', () => {
    const resolved = resolveModel(
      overrides({ default: { model: SONNET_5_5 } }),
      P,
      undefined,
      inputs({ node: { effort: 'low' } }),
    );
    expect(resolved).toEqual({
      model: SONNET_5_5,
      modelSource: 'flag',
      effort: 'low',
      effortSource: 'dag',
    });
  });

  it.each([
    ['a Sonnet 5 binding', undefined, { model: DEFAULT_AGENT_MODEL }, 'high'],
    [
      'a flag naming Haiku',
      { default: { model: HAIKU_MODEL } },
      undefined,
      'off',
    ],
    [
      'a flag naming 5.6 Luna',
      { default: { model: GPT5_6_LUNA_MODEL } },
      undefined,
      'low',
    ],
    [
      'an unregistered Claude model',
      { default: { model: 'claude-future-9' } },
      undefined,
      DEFAULT_RUN_EFFORT,
    ],
  ])(
    "with no effort set, %s runs at the model's own effort",
    (_name, flag, binding, effort) => {
      expect(
        resolveModel(overrides(flag), P, binding, inputs({ task: undefined })),
      ).toMatchObject({ effort, effortSource: 'builtin' });
    },
  );

  it("never lets the flag's default override a coded model or effort", () => {
    const flag = overrides({
      default: { model: SONNET_5_5, effort: 'high' },
    });
    expect(
      resolveModel(flag, P, undefined, inputs({ node: { model: SOL_6_2 } })),
    ).toMatchObject({ model: SOL_6_2, modelSource: 'dag' });
    expect(
      resolveModel(flag, P, { effort: 'low' }, inputs({ task: undefined })),
    ).toMatchObject({ effort: 'low', effortSource: 'binding' });
  });

  it('lets a flag entry that names the task or program beat the code at that scope', () => {
    expect(
      resolveModel(
        overrides({
          programs: { [P]: { tasks: { review: { model: SONNET_5_5 } } } },
        }),
        P,
        undefined,
        inputs({ node: { model: SOL_6_2 } }),
      ),
    ).toMatchObject({ model: SONNET_5_5, modelSource: 'flag' });
    expect(
      resolveModel(
        overrides({ programs: { [P]: { model: SONNET_5_5 } } }),
        P,
        { model: SOL_6_2 },
        inputs({ task: undefined }),
      ),
    ).toMatchObject({ model: SONNET_5_5, modelSource: 'flag' });
  });

  it('skips a coded model the wizard does not accept', () => {
    expect(
      resolveModel(
        overrides(undefined),
        P,
        undefined,
        inputs({ node: { model: 'openai/gpt-4o' } }),
      ),
    ).toMatchObject({ model: DEFAULT_RUN_MODEL, modelSource: 'builtin' });
  });

  it('reports minimal on a Claude model as the low Pi sends, and keeps it on GPT', () => {
    const minimal = (model: string) =>
      resolveModel(
        overrides({ default: { model, effort: 'minimal' } }),
        P,
        undefined,
        inputs(),
      ).effort;
    expect(minimal(SONNET_5_5)).toBe('low');
    expect(minimal(SOL_6_2)).toBe('minimal');
  });

  it('takes any GPT 5+ or Claude model from a flag entry, but only a registered one from code', () => {
    const typo = 'openai/gpt-6.1-tera';
    expect(
      resolveModel(
        overrides(undefined),
        P,
        { model: typo },
        inputs({ node: { model: typo } }),
      ),
    ).toMatchObject({ model: DEFAULT_RUN_MODEL, modelSource: 'builtin' });
    expect(
      resolveModel(
        overrides({ default: { model: typo } }),
        P,
        undefined,
        inputs(),
      ),
    ).toMatchObject({ model: typo, modelSource: 'flag' });
  });

  it('lets --model beat every step for the model only', () => {
    expect(
      resolveModel(
        overrides(FULL.flagTask),
        P,
        undefined,
        inputs({ node: { effort: 'low' } }),
        GPT5_6_SOL_MODEL,
      ),
    ).toEqual({
      model: GPT5_6_SOL_MODEL,
      modelSource: 'cli',
      effort: 'low',
      effortSource: 'dag',
    });
  });
});

// Targeting sends cloud runs to `control`; the code doesn't skip them, so a rollback through `control` reaches cloud.
describe('cloud runs', () => {
  it('read wizard-model-overrides like local runs', async () => {
    vi.resetModules();
    vi.doMock('@env', async (importOriginal) => ({
      ...(await importOriginal<object>()),
      RUN_SURFACE: 'cloud',
    }));
    try {
      const onCloud = await import(
        '@agent/runner/switchboard/model-resolution'
      );
      const ctx: SwitchboardCtx = {
        program: 'posthog-integration',
        binding: DEFAULT_BINDING,
        flags: { [MO]: 'control' },
        flagPayloads: { [MO]: { default: { model: SOL_6_2 } }, [GA]: GATEWAY },
      };
      expect(
        onCloud.resolveModelFor(ctx, { harness: Harness.pi }),
      ).toMatchObject({
        model: SOL_6_2,
        modelSource: 'flag',
      });
    } finally {
      vi.doUnmock('@env');
      vi.resetModules();
    }
  });
});

describe('the truth table — wizard-model-overrides on linear runs', () => {
  const TERRA_HIGH: ProgramBinding = {
    sequence: Sequence.linear,
    harness: Harness.pi,
    model: GPT5_6_TERRA_MODEL,
    thinkingLevel: 'high',
  };
  const flag = (payload: unknown) => ({
    flags: { [MO]: 'variant-b' },
    flagPayloads: { [MO]: payload, [GA]: GATEWAY },
  });
  runBindingCases([
    {
      name: 'a default entry moves a program with no coded model',
      ctx: {
        program: 'audit',
        ...flag({ default: { model: SOL_6_2 } }),
      },
      // The new model takes its own effort, not the default's.
      binding: { ...LINEAR_DEFAULT, model: SOL_6_2, thinkingLevel: 'medium' },
      trace: {
        harness: 'binding',
        sequence: 'binding',
        model: 'flag',
        effort: 'builtin',
      },
    },
    {
      name: "a default entry leaves a binding's own model and effort",
      ctx: {
        program: 'ai-observability',
        binding: TERRA_HIGH,
        ...flag({ default: { model: SOL_6_2, effort: 'low' } }),
      },
      binding: {
        ...LINEAR_DEFAULT,
        model: GPT5_6_TERRA_MODEL,
        thinkingLevel: 'high',
      },
    },
    {
      name: "a program entry beats that program's binding",
      ctx: {
        program: 'ai-observability',
        binding: TERRA_HIGH,
        ...flag({ programs: { 'ai-observability': { effort: 'medium' } } }),
      },
      binding: {
        ...LINEAR_DEFAULT,
        model: GPT5_6_TERRA_MODEL,
        thinkingLevel: 'medium',
      },
    },
    {
      name: 'an entry for another program changes nothing',
      ctx: {
        program: 'audit',
        ...flag({ programs: { metrics: { model: SOL_6_2 } } }),
      },
      binding: LINEAR_DEFAULT,
    },
  ]);
});

const ALL_FLAG_KEYS = Object.entries(constants)
  .filter(([name]) => name.endsWith('_FLAG_KEY'))
  .map(([, value]) => value as string);

describe('WIZARD_FLAG_KEYS', () => {
  // A key missing from the set is never evaluated, so its flag silently stops routing.
  it('covers every declared flag key', () => {
    expect([...constants.WIZARD_FLAG_KEYS].sort()).toEqual(
      [...ALL_FLAG_KEYS].sort(),
    );
  });
});

describe('isolation — everything on at once', () => {
  const flags = Object.fromEntries(ALL_FLAG_KEYS.map((k) => [k, 'true']));
  const flagPayloads = Object.fromEntries(
    ALL_FLAG_KEYS.map((k) => [
      k,
      { model: 'gpt-5-6-terra', effort: 'high', sequence: 'orchestrator' },
    ]),
  );

  it('no flag reroutes a program, and every program keeps its own model', () => {
    // No flag routes harness or sequence, and an unreadable allowlist sets the override payload aside.
    const cases: Array<[ProgramBinding, object]> = [
      [DEFAULT_BINDING, LINEAR_DEFAULT],
      [
        {
          sequence: Sequence.linear,
          harness: Harness.pi,
          model: GPT5_6_TERRA_MODEL,
          thinkingLevel: 'high',
        },
        { ...LINEAR_DEFAULT, model: GPT5_6_TERRA_MODEL, thinkingLevel: 'high' },
      ],
      [
        {
          sequence: Sequence.orchestrator,
          harness: Harness.anthropic,
          model: DEFAULT_AGENT_MODEL,
        },
        {
          sequence: Sequence.orchestrator,
          harness: Harness.anthropic,
          model: DEFAULT_AGENT_MODEL,
          thinkingLevel: 'high', // Sonnet 5's own effort
        },
      ],
    ];
    for (const program of ['self-driving', 'posthog-integration']) {
      for (const [binding, expected] of cases) {
        const ctx: SwitchboardCtx = { program, binding, flags, flagPayloads };
        expect(resolveBinding(ctx)).toEqual(expected);
        expect(ctx.trace?.harness).toBe('binding');
        expect(ctx.trace?.sequence).toBe('binding');
      }
    }
  });
});

describe('seam scan — routing reads live only in flags/', () => {
  const switchboardDir = join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
  );
  // orchestrator-runner consumes a flags/ resolver; it may pass the snapshot through, never index it.
  for (const file of [
    'harness.ts',
    'sequence.ts',
    'models.ts',
    'index.ts',
    'model-resolution.ts',
    '../sequence/orchestrator/orchestrator-runner.ts',
  ]) {
    it(`${file} contains no direct flag reads or flag-key imports`, () => {
      const src = readFileSync(join(switchboardDir, file), 'utf8');
      expect(src).not.toMatch(/ctx\.flags\[/);
      expect(src).not.toMatch(/flags\[['"`]/);
      expect(src).not.toMatch(/WIZARD_\w+_FLAG_KEY/);
    });
  }
});
