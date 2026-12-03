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
  GPT5_6_LUNA_MODEL,
  GPT5_6_SOL_MODEL,
  GPT5_6_TERRA_MODEL,
  Harness,
  Sequence,
  WIZARD_MODEL_OVERRIDES_FLAG_KEY,
  WIZARD_SELF_DRIVING_USE_PI_HARNESS_FLAG_KEY,
} from '@shared/constants';
import {
  DEFAULT_BINDING,
  resolveBinding,
  type ProgramBinding,
  type SwitchboardCtx,
} from '@agent/runner/switchboard';
import {
  parseModelOverrides,
  readModelOverrides,
  unknownTaskOverrides,
  type ModelOverrides,
} from '@agent/runner/switchboard/flags';
import { SELF_DRIVING_EXPERIMENT } from '@agent/runner/switchboard/flags/self-driving';
import {
  resolveModel,
  type ModelInputs,
} from '@agent/runner/switchboard/model-resolution';
import { runBindingCases } from './binding-cases.no-jest';

vi.mock('@utils/analytics');

const SD = WIZARD_SELF_DRIVING_USE_PI_HARNESS_FLAG_KEY;
const MO = WIZARD_MODEL_OVERRIDES_FLAG_KEY;
const SONNET_5_5 = 'claude-sonnet-5-5';
const SOL_6_2 = 'openai/gpt-6.2-sol';

const LINEAR_DEFAULT = {
  sequence: Sequence.linear,
  harness: Harness.pi,
  model: DEFAULT_RUN_MODEL,
  thinkingLevel: DEFAULT_RUN_EFFORT,
} as const;
const BUILTIN_TRACE = { model: 'builtin', effort: 'builtin' } as const;

describe('flag declarations', () => {
  it('self-driving pi covers exactly self-driving', () => {
    expect(SELF_DRIVING_EXPERIMENT.program).toBe('self-driving');
    expect(SELF_DRIVING_EXPERIMENT.flags.useFlag).toBe(SD);
  });
});

describe('the truth table — self-driving × its pi payload flag', () => {
  runBindingCases([
    {
      name: 'off/absent → the default route',
      ctx: { program: 'self-driving', flags: {} },
      binding: LINEAR_DEFAULT,
    },
    {
      name: 'on + payload → its sequence; a legacy model and effort are ignored',
      ctx: {
        program: 'self-driving',
        flags: { [SD]: 'true' },
        flagPayloads: {
          [SD]: {
            model: 'gpt-5-6-terra',
            effort: 'high',
            sequence: 'orchestrator',
          },
        },
      },
      binding: { ...LINEAR_DEFAULT, sequence: Sequence.orchestrator },
      trace: {
        harness: 'flag',
        sequence: 'payload',
        ...BUILTIN_TRACE,
      },
    },
    {
      name: 'on + JSON-string payload → parsed and routed the same',
      ctx: {
        program: 'self-driving',
        flags: { [SD]: 'true' },
        flagPayloads: { [SD]: JSON.stringify({ sequence: 'orchestrator' }) },
      },
      binding: { ...LINEAR_DEFAULT, sequence: Sequence.orchestrator },
    },
    {
      name: 'on + the Anthropic harness → a Claude model, since that harness runs nothing else',
      ctx: {
        program: 'self-driving',
        flags: { [SD]: 'true' },
        flagPayloads: { [SD]: { harness: 'anthropic' } },
      },
      binding: {
        ...LINEAR_DEFAULT,
        harness: Harness.anthropic,
        model: DEFAULT_AGENT_MODEL,
      },
    },
    {
      name: 'on + invalid payload → fail closed to the default',
      ctx: {
        program: 'self-driving',
        flags: { [SD]: 'true' },
        flagPayloads: { [SD]: { harness: 'banana' } },
      },
      binding: LINEAR_DEFAULT,
    },
    {
      name: 'on + missing payload → fail closed to the default',
      ctx: { program: 'self-driving', flags: { [SD]: 'true' } },
      binding: LINEAR_DEFAULT,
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

  it('drops each bad entry on its own and keeps the rest', () => {
    const parsed = parseModelOverrides({
      default: { model: 'gpt-6-1-terra', effort: 'medium' },
      programs: {
        'error-tracking': { effort: 'banana', tasks: { report: 'luna' } },
        'Bad Id': { model: SOL_6_2 },
        metrics: { model: SOL_6_2, colour: 'red' },
      },
      extra: true,
    });
    expect(parsed.default).toEqual({ effort: 'medium' });
    expect(parsed.programs).toEqual({
      'error-tracking': { tasks: {} },
      metrics: { model: SOL_6_2, tasks: {} },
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
        { [MO]: { default: { model: SOL_6_2 } } },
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
    planner: 'claude-sonnet-5',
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
      'the planner',
      {
        ...FULL,
        flagTask: {},
        node: {},
        flagProgram: {},
        binding: {},
        flagDefault: {},
      },
      'claude-sonnet-5',
      'planner',
    ],
    [
      'the built-in default',
      {
        flagTask: {},
        node: {},
        flagProgram: {},
        binding: {},
        flagDefault: {},
        planner: undefined,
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
        inputs({ node: steps.node, planner: steps.planner }),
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

describe('the truth table — wizard-model-overrides on linear runs', () => {
  const TERRA_HIGH: ProgramBinding = {
    sequence: Sequence.linear,
    harness: Harness.pi,
    model: GPT5_6_TERRA_MODEL,
    thinkingLevel: 'high',
  };
  const flag = (payload: unknown) => ({
    flags: { [MO]: 'variant-b' },
    flagPayloads: { [MO]: payload },
  });
  runBindingCases([
    {
      name: 'a default entry moves a program with no coded model',
      ctx: {
        program: 'audit',
        ...flag({ default: { model: SOL_6_2 } }),
      },
      binding: { ...LINEAR_DEFAULT, model: SOL_6_2 },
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
      binding: { ...LINEAR_DEFAULT, model: GPT5_6_TERRA_MODEL },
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

  it('only self-driving reroutes; every program keeps its own model', () => {
    const covered: SwitchboardCtx = {
      program: 'self-driving',
      binding: DEFAULT_BINDING,
      flags,
      flagPayloads,
    };
    expect(resolveBinding(covered)).toEqual({
      ...LINEAR_DEFAULT,
      sequence: Sequence.orchestrator, // from its own payload only
    });
    // That payload is no override document, so wizard-model-overrides sets nothing.
    const uncovered: Array<[ProgramBinding, object]> = [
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
          thinkingLevel: DEFAULT_RUN_EFFORT,
        },
      ],
    ];
    for (const [binding, expected] of uncovered) {
      const ctx: SwitchboardCtx = {
        program: 'uncovered-program',
        binding,
        flags,
        flagPayloads,
      };
      expect(resolveBinding(ctx)).toEqual(expected);
      expect(ctx.trace?.harness).toBe('binding');
      expect(ctx.trace?.sequence).toBe('binding');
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
