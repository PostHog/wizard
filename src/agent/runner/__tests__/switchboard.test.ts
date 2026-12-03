/**
 * Switchboard machinery tests: binding registry lockstep, precedence chains,
 * trace stamping, model capabilities, and structural clamps. Per-experiment
 * flag behavior and cross-program isolation live in one file per experiment
 * under `switchboard/flags/__tests__/`.
 *
 * Every resolution test is a BindingCase: (SwitchboardCtx in) → (full
 * four-axis resolveBinding out), optionally pinning the trace.
 * `modelCapabilities` is the second pure stage (effective effort) and is
 * asserted directly.
 */
import { describe, it, expect } from 'vitest';
import {
  DEFAULT_AGENT_MODEL,
  DEFAULT_RUN_EFFORT,
  DEFAULT_RUN_MODEL,
  GPT5_6_LUNA_MODEL,
  GPT5_6_SOL_MODEL,
  GPT5_6_TERRA_MODEL,
  HAIKU_MODEL,
  SONNET_5_MODEL,
  Harness,
  Sequence,
  WIZARD_MODEL_OVERRIDES_FLAG_KEY,
  WIZARD_SELF_DRIVING_USE_PI_HARNESS_FLAG_KEY,
} from '@shared/constants';
import {
  DEFAULT_BINDING,
  resolveBinding,
  resolveScanBinding,
  type ProgramBinding,
  type SwitchboardCtx,
} from '@agent/runner/switchboard';
import {
  modelCapabilities,
  MINT_ALLOWED_EFFORTS,
  isValidModel,
  requireKnownModel,
  TRIAGE_MODELS,
  VALID_MODELS,
} from '@agent/runner/switchboard/models';
import { runBindingCases } from '@agent/runner/switchboard/flags/__tests__/binding-cases.no-jest';

const SD = WIZARD_SELF_DRIVING_USE_PI_HARNESS_FLAG_KEY;
// A flag payload that asks for the orchestrator; its legacy model key is ignored.
const SD_PAYLOAD = { model: 'gpt-5-6-terra', sequence: 'orchestrator' };

const DEFAULT_RESOLVED = {
  sequence: Sequence.linear,
  harness: Harness.pi,
  model: DEFAULT_RUN_MODEL,
  thinkingLevel: DEFAULT_RUN_EFFORT,
} as const;

// Bindings a program config may declare.
const TERRA_HIGH: ProgramBinding = {
  sequence: Sequence.linear,
  harness: Harness.pi,
  model: GPT5_6_TERRA_MODEL,
  thinkingLevel: 'high',
};
const ORCHESTRATOR_PI: ProgramBinding = {
  sequence: Sequence.orchestrator,
  harness: Harness.pi,
  model: DEFAULT_AGENT_MODEL,
};
const ORCHESTRATOR_ANTHROPIC: ProgramBinding = {
  sequence: Sequence.orchestrator,
  harness: Harness.anthropic,
  model: DEFAULT_AGENT_MODEL,
};

const BINDING_TRACE = {
  harness: 'binding',
  model: 'binding',
  effort: 'builtin',
  sequence: 'binding',
} as const;
const BUILTIN_TRACE = {
  harness: 'binding',
  model: 'builtin',
  effort: 'builtin',
  sequence: 'binding',
} as const;

describe('switchboard program bindings', () => {
  runBindingCases([
    {
      name: 'a declared binding sets every axis it names',
      ctx: { program: 'bound-program', binding: TERRA_HIGH, flags: {} },
      binding: {
        sequence: Sequence.linear,
        harness: Harness.pi,
        model: GPT5_6_TERRA_MODEL,
        thinkingLevel: 'high',
      },
      trace: { ...BINDING_TRACE, effort: 'binding' },
    },
    {
      name: 'a binding without an effort takes the built-in effort',
      ctx: { program: 'bound-program', binding: ORCHESTRATOR_PI, flags: {} },
      binding: {
        sequence: Sequence.orchestrator,
        harness: Harness.pi,
        model: DEFAULT_AGENT_MODEL,
        thinkingLevel: DEFAULT_RUN_EFFORT,
      },
      trace: BINDING_TRACE,
    },
    {
      name: 'a binding may pick the Anthropic harness',
      ctx: {
        program: 'bound-program',
        binding: ORCHESTRATOR_ANTHROPIC,
        flags: {},
      },
      binding: {
        sequence: Sequence.orchestrator,
        harness: Harness.anthropic,
        model: DEFAULT_AGENT_MODEL,
        thinkingLevel: DEFAULT_RUN_EFFORT,
      },
      trace: BINDING_TRACE,
    },
    {
      name: 'a program with no binding runs DEFAULT_BINDING on the built-in model and effort',
      ctx: { program: 'not-a-program', flags: {} },
      binding: DEFAULT_RESOLVED,
      trace: BUILTIN_TRACE,
    },
  ]);
});

describe('switchboard CLI precedence (dev builds)', () => {
  runBindingCases([
    {
      name: "cliHarness wins over the binding's harness",
      ctx: {
        program: 'bound-program',
        binding: ORCHESTRATOR_ANTHROPIC,
        flags: {},
        cliHarness: Harness.pi,
      },
      binding: {
        sequence: Sequence.orchestrator,
        harness: Harness.pi,
        model: DEFAULT_AGENT_MODEL,
        thinkingLevel: DEFAULT_RUN_EFFORT,
      },
      trace: { ...BINDING_TRACE, harness: 'cli' },
    },
    {
      name: 'cliModel wins for the model; the route flag still sets harness + sequence',
      ctx: {
        program: 'self-driving',
        flags: { [SD]: 'true' },
        flagPayloads: { [SD]: SD_PAYLOAD },
        cliModel: 'openai/o4-mini',
      },
      binding: {
        sequence: Sequence.orchestrator,
        harness: Harness.pi,
        model: 'openai/o4-mini',
        thinkingLevel: DEFAULT_RUN_EFFORT,
      },
      trace: {
        harness: 'flag',
        model: 'cli',
        effort: 'builtin',
        sequence: 'payload',
      },
    },
    {
      name: 'cliHarness + cliModel pin both axes',
      ctx: {
        program: 'posthog-integration',
        flags: {},
        cliHarness: Harness.pi,
        cliModel: 'openai/gpt-5',
      },
      binding: { ...DEFAULT_RESOLVED, model: 'openai/gpt-5' },
      trace: { ...BUILTIN_TRACE, harness: 'cli', model: 'cli' },
    },
    {
      name: 'cliModel alone leaves every other axis at its default',
      ctx: {
        program: 'posthog-integration',
        flags: {},
        cliModel: 'openai/gpt-5',
      },
      binding: { ...DEFAULT_RESOLVED, model: 'openai/gpt-5' },
      trace: { ...BUILTIN_TRACE, model: 'cli' },
    },
  ]);
});

describe('switchboard decision trace', () => {
  runBindingCases([
    {
      name: 'nothing overrides → harness and sequence from the binding, model and effort built in',
      ctx: { program: 'posthog-integration', flags: {} },
      binding: DEFAULT_RESOLVED,
      trace: BUILTIN_TRACE,
    },
    {
      name: 'a route payload → harness traced to the flag, sequence to the payload',
      ctx: {
        program: 'self-driving',
        flags: { [SD]: 'true' },
        flagPayloads: { [SD]: SD_PAYLOAD },
      },
      binding: { ...DEFAULT_RESOLVED, sequence: Sequence.orchestrator },
      trace: { ...BUILTIN_TRACE, harness: 'flag', sequence: 'payload' },
    },
    {
      name: 'a model-overrides entry → model and effort traced to the flag',
      ctx: {
        program: 'self-driving',
        flags: { [WIZARD_MODEL_OVERRIDES_FLAG_KEY]: 'variant-b' },
        flagPayloads: {
          [WIZARD_MODEL_OVERRIDES_FLAG_KEY]: {
            programs: {
              'self-driving': { model: GPT5_6_TERRA_MODEL, effort: 'high' },
            },
          },
        },
      },
      binding: {
        ...DEFAULT_RESOLVED,
        model: GPT5_6_TERRA_MODEL,
        thinkingLevel: 'high',
      },
      trace: { ...BUILTIN_TRACE, model: 'flag', effort: 'flag' },
    },
  ]);
});

describe('switchboard composed clamp', () => {
  it('a composed sub-run is linear for every binding', () => {
    const cases: Array<[ProgramBinding, typeof DEFAULT_RESOLVED | object]> = [
      [DEFAULT_BINDING, DEFAULT_RESOLVED],
      [
        TERRA_HIGH,
        {
          ...DEFAULT_RESOLVED,
          model: GPT5_6_TERRA_MODEL,
          thinkingLevel: 'high',
        },
      ],
      [ORCHESTRATOR_PI, { ...DEFAULT_RESOLVED, model: DEFAULT_AGENT_MODEL }],
      [
        ORCHESTRATOR_ANTHROPIC,
        {
          ...DEFAULT_RESOLVED,
          harness: Harness.anthropic,
          model: DEFAULT_AGENT_MODEL,
        },
      ],
    ];
    for (const [binding, expected] of cases) {
      const ctx: SwitchboardCtx = {
        program: 'bound-program',
        binding,
        composed: true,
        flags: {},
        trace: {},
      };
      // The clamp holds every sequence at linear, orchestrator bindings included; other axes keep their bindings.
      expect(resolveBinding(ctx)).toEqual(expected);
      expect(ctx.trace?.sequence).toBe('composed');
    }
  });

  runBindingCases([
    {
      name: 'the dev CLI override cannot orchestrate a composed run either',
      ctx: {
        program: 'posthog-integration',
        composed: true,
        flags: {},
        cliSequence: Sequence.orchestrator,
      },
      binding: DEFAULT_RESOLVED,
      trace: { ...BUILTIN_TRACE, sequence: 'composed' },
    },
    {
      name: 'a composed run keeps its flag-routed harness — only the sequence is clamped',
      ctx: {
        program: 'self-driving',
        composed: true,
        flags: { [SD]: 'true' },
        flagPayloads: { [SD]: SD_PAYLOAD },
      },
      binding: DEFAULT_RESOLVED,
      trace: { ...BUILTIN_TRACE, harness: 'flag', sequence: 'composed' },
    },
  ]);
});

describe('switchboard modelCapabilities (stage 2: effective effort)', () => {
  it('marks the known reasoning models as reasoning', () => {
    for (const m of [SONNET_5_MODEL, HAIKU_MODEL, GPT5_6_TERRA_MODEL]) {
      expect(modelCapabilities(m).reasoning).toBe(true);
    }
  });

  it('defaults a non-reasoning openai model (gpt-4o) to no reasoning', () => {
    // The bug that no-op'd gpt-4o: reasoning:true → reasoning_effort → gateway
    // UnsupportedParamsError.
    expect(modelCapabilities('openai/gpt-4o').reasoning).toBe(false);
  });

  it('sets reasoning effort per model across the gpt-5.6 line', () => {
    // The gpt-5.6 line are reasoning models despite the openai/ prefix; they opt in past the default-off.
    for (const m of [GPT5_6_LUNA_MODEL, GPT5_6_TERRA_MODEL, GPT5_6_SOL_MODEL]) {
      expect(modelCapabilities(m).reasoning).toBe(true);
    }
    // luna stays low (fast); terra and sol run medium, the level the mint pins.
    expect(modelCapabilities(GPT5_6_LUNA_MODEL).thinkingLevel).toBe('low');
    expect(modelCapabilities(GPT5_6_TERRA_MODEL).thinkingLevel).toBe('medium');
    expect(modelCapabilities(GPT5_6_SOL_MODEL).thinkingLevel).toBe('medium');
    // The anthropic default carries an explicit effort: an unpinned reasoning
    // model leaves the level to the harness, which the mint then refuses.
    expect(modelCapabilities(DEFAULT_AGENT_MODEL).thinkingLevel).toBe('high');
  });

  // The mint pins effort per model, so a reasoning model resolving to a level
  // outside its pin is refused mid-run with no tool calls.
  it('resolves every model to an effort the mint allows', () => {
    for (const model of VALID_MODELS) {
      const { reasoning, thinkingLevel } = modelCapabilities(model);
      const allowed = MINT_ALLOWED_EFFORTS[model] ?? [];
      // A reasoning model with no pinned level sends the harness default, which
      // is never one of the mint's levels; no reasoning at all is its "none".
      const declared = reasoning ? thinkingLevel ?? 'harness-default' : 'off';
      expect([model, allowed.includes(declared as never)]).toEqual([
        model,
        true,
      ]);
    }
  });

  it('defaults unregistered models: Claude and the OpenAI reasoning family on, other OpenAI models off', () => {
    expect(modelCapabilities('claude-future-9').reasoning).toBe(true);
    expect(modelCapabilities('openai/gpt-6.2-sol')).toEqual({
      reasoning: true,
      thinkingLevel: 'medium',
    });
    expect(modelCapabilities('openai/whatever').reasoning).toBe(false);
  });

  it('a binding thinkingLevel override rides only a reasoning model', () => {
    expect(modelCapabilities(GPT5_6_TERRA_MODEL, 'high').thinkingLevel).toBe(
      'high',
    );
    expect(modelCapabilities(GPT5_6_TERRA_MODEL).thinkingLevel).toBe('medium');
    expect(
      modelCapabilities('openai/gpt-4o', 'high').thinkingLevel,
    ).toBeUndefined();
  });
});

describe('switchboard model allow-list', () => {
  /**
   * The gateway's mint allow-list, as Django pins it into `allowed_models`
   * (`WIZARD_MODEL_ALLOWLIST` in posthog `posthog/llm/wizard_gateway_token.py`),
   * with the `openai/` prefix Django strips already off. The gateway refuses a
   * model outside it, so this list bounds what the wizard may dispatch.
   */
  const GATEWAY_ALLOWLIST = [
    'claude-sonnet-5',
    'claude-haiku-4-5',
    'gpt-5.6-luna',
    'gpt-5.6-sol',
    'gpt-5.6-terra',
    'gpt-6-sol',
  ];
  const bare = (model: string): string => model.replace(/^openai\//, '');

  it('registers only models on the gateway mint allow-list', () => {
    expect([...VALID_MODELS].map(bare).sort()).toEqual(
      [...GATEWAY_ALLOWLIST].sort(),
    );
    // Triage runs on the same token, so its models are bound by the same list.
    for (const model of Object.values(TRIAGE_MODELS)) {
      expect(GATEWAY_ALLOWLIST).toContain(bare(model));
    }
  });

  it('accepts registered models and the two families; the gateway decides admission', () => {
    for (const m of [
      DEFAULT_AGENT_MODEL,
      SONNET_5_MODEL,
      HAIKU_MODEL,
      GPT5_6_LUNA_MODEL,
      GPT5_6_TERRA_MODEL,
      GPT5_6_SOL_MODEL,
      'openai/gpt-6.1-terra',
      'openai/gpt-6.2-sol',
      'openai/gpt-10',
      'claude-sonnet-5-5',
      'claude-opus-4-8',
    ]) {
      expect([m, isValidModel(m)]).toEqual([m, true]);
    }
    for (const m of [
      'openai/gpt-4o',
      'openai/o4-mini',
      'gpt-6.2-sol',
      'gpt-6-1-terra',
      'openai/GPT-6',
      'claude',
      'claude-sonnet',
      '',
      undefined,
    ]) {
      expect([m, isValidModel(m)]).toEqual([m, false]);
    }
  });

  it('requireKnownModel takes the first accepted candidate', () => {
    expect(requireKnownModel(undefined, GPT5_6_TERRA_MODEL)).toBe(
      GPT5_6_TERRA_MODEL,
    );
    expect(requireKnownModel('openai/gpt-4o', GPT5_6_TERRA_MODEL)).toBe(
      GPT5_6_TERRA_MODEL,
    );
  });

  it('requireKnownModel throws loud when no candidate is accepted', () => {
    // A dead/empty id must fail here, not reach the gateway.
    expect(() => requireKnownModel(undefined, '', 'openai/gpt-4o')).toThrow(
      /No valid model/,
    );
  });
});

describe('a project scan binding', () => {
  const scan = (ctx: Partial<SwitchboardCtx> = {}) =>
    resolveScanBinding({
      program: 'posthog-integration',
      binding: DEFAULT_BINDING,
      flags: {},
      ...ctx,
    });

  it('is linear on the triage model of the harness the run resolves to', () => {
    expect(scan()).toEqual({
      sequence: Sequence.linear,
      harness: Harness.pi,
      model: TRIAGE_MODELS[Harness.pi],
    });
  });

  it('follows a --harness override', () => {
    expect(scan({ cliHarness: Harness.anthropic })).toEqual({
      sequence: Sequence.linear,
      harness: Harness.anthropic,
      model: TRIAGE_MODELS[Harness.anthropic],
    });
  });

  it('follows a flag payload that names a harness, and ignores its sequence', () => {
    expect(
      scan({
        program: 'self-driving',
        flags: { [SD]: 'true' },
        flagPayloads: { [SD]: { ...SD_PAYLOAD, harness: 'anthropic' } },
      }),
    ).toEqual({
      sequence: Sequence.linear,
      harness: Harness.anthropic,
      model: TRIAGE_MODELS[Harness.anthropic],
    });
  });
});
