/** A flow with no planner prompt is queued from its frontmatter; one with a planner prompt keeps its planner. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('@utils/analytics', () => ({
  analytics: {
    wizardCapture: vi.fn(),
    setTag: vi.fn(),
    capture: vi.fn(),
    captureException: vi.fn(),
  },
}));
vi.mock('@shared/skill-menu', () => ({
  fetchSkillMenu: () => Promise.resolve(null),
}));
vi.mock('../../../switchboard', async () => {
  const { VALID_MODELS } = await import('../../../switchboard/models');
  return {
    resolveHarness: () => ({ harness: 'pi', model: [...VALID_MODELS][0] }),
    getHarness: () => ({ runTask: (inputs: unknown) => harnessRun(inputs) }),
  };
});
import { ErrorCodes } from '@shared/errors';
import { analytics } from '@utils/analytics';
import { RunOutcome } from '../../../shared/types';
import { runOrchestrator } from '../orchestrator-runner';
import type { SequenceContext } from '../../../shared/types';
import type { QueueStore } from '../queue';

const FLOW: Record<string, string> = {
  report: '---\nsink: true\ndependsOn: [capture]\n---\nreport',
  capture: '---\ndependsOn: [install, logs]\n---\ncapture',
  logs: '---\ndependsOn: [install]\noptional: true\n---\nlogs',
  install: '---\ndependsOn: []\n---\ninstall',
  warehouse: '---\nrunnerSeeded: true\n---\nwarehouse',
};
const PLANNER = '---\nseed: true\n---\nplan';

type Inputs = {
  model: string;
  effort?: string;
  emit: (event: { kind: 'handoff'; text: string }) => void;
  analyticsProperties: { task_type: string; task_id?: string };
  orchestrator: { store: QueueStore };
};

let seededTasks = false;
let traitKeys: Record<string, readonly string[]> | undefined;
let bundleFails = false;
let bundled: Record<string, string> | undefined;
let ran: string[] = [];
let models: Record<string, { model: string; effort?: string }> = {};
let queue: QueueStore | undefined;
let notice: { title: string } | undefined;
let interaction: unknown;
let emit = vi.fn();

/** The fake harness: a planner queues install then report, and every task completes. */
function harnessRun(raw: unknown) {
  const inputs = raw as Inputs;
  const { store } = inputs.orchestrator;
  const type = inputs.analyticsProperties.task_type;
  queue = store;
  ran.push(type);
  models[type] = { model: inputs.model, effort: inputs.effort };
  if (type === 'seed') {
    const install = store.enqueue({ type: 'install' });
    store.enqueue({ type: 'report', dependsOn: [install.id] });
  } else {
    if (type === 'report') inputs.emit({ kind: 'handoff', text: '# Report' });
    store.complete(inputs.analyticsProperties.task_id as string);
  }
  return Promise.resolve({ kind: 'success' as const });
}

describe('queueing a flow from its frontmatter', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frontmatter-queue-'));
    seededTasks = false;
    traitKeys = undefined;
    bundleFails = false;
    bundled = FLOW;
    ran = [];
    models = {};
    queue = undefined;
    notice = undefined;
    interaction = undefined;
    emit = vi.fn();
    vi.mocked(analytics.wizardCapture).mockClear();
    vi.mocked(analytics.setTag).mockClear();
    vi.mocked(analytics.captureException).mockClear();
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (
    excluded: string[] = [],
    flags: Record<string, string> = {},
    flagPayloads: Record<string, unknown> = {},
  ) =>
    runOrchestrator({
      config: {
        programId: 'flow',
        wizardFlags: {},
        wizardFlagPayloads: {},
        switchboard: {
          program: 'flow',
          binding: { sequence: 'orchestrator', harness: 'pi' },
          flags,
          flagPayloads,
        } as never,
        excludedTaskTypes: () => excluded,
        traitKeys: traitKeys && (() => traitKeys),
        agentPrompts:
          bundled &&
          (() =>
            bundleFails
              ? Promise.reject(new Error('Cannot find module'))
              : Promise.resolve(bundled)),
        seedTasks: () =>
          seededTasks ? [{ type: 'warehouse', ...(notice && { notice }) }] : [],
      },
      input: { installDir: dir, flags: { ci: true } },
      boot: {
        skillsBaseUrl: 'https://skills.test',
        wizardFlags: {},
        credentials: {
          projectId: 1,
          projectApiKey: 'phc_test',
          host: {
            apiHost: 'https://us.posthog.test',
            appHost: 'https://us.posthog.test',
          },
        },
      },
      emit,
      interaction,
    } as unknown as SequenceContext);

  const seeded = () =>
    vi
      .mocked(analytics.wizardCapture)
      .mock.calls.find(([event]) => event === 'orchestrator seeded')?.[1];

  it('resolves each task scope by scope: a flag task entry, then the prompt, then the flag default', async () => {
    const MO = 'wizard-model-overrides';
    bundled = {
      ...FLOW,
      capture:
        '---\ndependsOn: [install, logs]\nmodel_pi: openai/gpt-5.6-terra\neffort_pi: low\n---\ncapture',
      report:
        '---\nsink: true\ndependsOn: [capture]\nmodel_pi: openai/gpt-5.6-luna\n---\nreport',
    };

    await run(
      [],
      { [MO]: 'variant-b' },
      {
        'wizard-gateway-allowlist': {
          models: ['claude-sonnet-5-5', 'gpt-6.2-sol', 'gpt-5.6-terra'],
          efforts: ['low', 'medium', 'high'],
          programs: ['flow'],
        },
        [MO]: {
          default: { model: 'claude-sonnet-5-5', effort: 'high' },
          programs: {
            flow: {
              tasks: {
                report: { model: 'openai/gpt-6.2-sol' },
                ghost: { effort: 'low' },
                // This flow has no planner, so its seed entry names no task either.
                seed: { effort: 'high' },
              },
            },
          },
        },
      },
    );

    expect(models).toEqual({
      install: { model: 'claude-sonnet-5-5', effort: 'high' },
      logs: { model: 'claude-sonnet-5-5', effort: 'high' },
      capture: { model: 'openai/gpt-5.6-terra', effort: 'low' },
      report: { model: 'openai/gpt-6.2-sol', effort: 'high' },
    });
    const captured = (name: string) =>
      vi
        .mocked(analytics.wizardCapture)
        .mock.calls.filter(([event]) => event === name)
        .map(([, props]) => props);
    expect(captured('orchestrator task models')[0]).toMatchObject({
      capture: 'openai/gpt-5.6-terra',
      task_model_sources: {
        install: 'flag',
        capture: 'dag',
        report: 'flag',
      },
      task_effort_sources: { install: 'flag', capture: 'dag', report: 'flag' },
      model_overrides_variant: 'variant-b',
    });
    // The task events name the model each task ran on, not the harness pick's.
    expect(
      captured('orchestrator task started').map((props) => [
        (props as { type: string }).type,
        (props as { model: string }).model,
      ]),
    ).toEqual(Object.entries(models).map(([type, m]) => [type, m.model]));
    expect(captured('model override rejected')).toEqual([
      {
        variant: 'variant-b',
        rejected_count: 2,
        reasons: { 'unknown task': 2 },
        sample: [
          { scope: 'programs.flow.tasks.ghost', reason: 'unknown task' },
          { scope: 'programs.flow.tasks.seed', reason: 'unknown task' },
        ],
      },
    ]);
  });

  it('runs the bundled tasks in order, with no planner', async () => {
    const result = await run();
    expect(result.outcome).toBe(RunOutcome.Success);
    expect(ran).toEqual(['install', 'logs', 'capture', 'report']);
    expect(seeded()).toEqual({
      task_count: 4,
      types: ['install', 'logs', 'capture', 'report'],
      source: 'frontmatter',
    });
  });

  it("leaves out the run's excluded tasks and keeps the order around them", async () => {
    const result = await run(['logs']);
    expect(result.outcome).toBe(RunOutcome.Success);
    expect(ran).toEqual(['install', 'capture', 'report']);
    const capture = queue?.list().find((task) => task.type === 'capture');
    const install = queue?.list().find((task) => task.type === 'install');
    expect(capture?.dependsOn).toEqual([install?.id]);
  });

  it("leaves out a task whose skipWhen holds for the project's traits", async () => {
    bundled = {
      ...FLOW,
      logs: "---\ndependsOn: [install]\noptional: true\nskipWhen: { callsLlmApi: 'no' }\n---\nlogs",
    };
    traitKeys = { callsLlmApi: ['no'] };
    expect((await run()).outcome).toBe(RunOutcome.Success);
    expect(ran).toEqual(['install', 'capture', 'report']);

    // A trait the project has no value for skips nothing.
    ran = [];
    traitKeys = { framework: ['nextjs'] };
    expect((await run()).outcome).toBe(RunOutcome.Success);
    expect(ran).toEqual(['install', 'logs', 'capture', 'report']);
  });

  it('runs a task the wizard queued first after the bundled tasks, and the report after it', async () => {
    seededTasks = true;
    const result = await run();
    expect(result.outcome).toBe(RunOutcome.Success);
    expect(ran).toEqual(['install', 'logs', 'capture', 'warehouse', 'report']);
    const idOf = (type: string) =>
      queue?.list().find((task) => task.type === type)?.id;
    const waitsFor = (type: string) =>
      queue?.list().find((task) => task.type === type)?.dependsOn ?? [];
    expect([...waitsFor('warehouse')].sort()).toEqual(
      [idOf('install'), idOf('logs'), idOf('capture')].sort(),
    );
    expect(waitsFor('report')).toContain(idOf('warehouse'));
    expect(seeded()).toEqual({
      task_count: 5,
      types: ['warehouse', 'install', 'logs', 'capture', 'report'],
      source: 'frontmatter',
    });
  });

  it('fails with its own code when the bundled graph cannot be ordered', async () => {
    bundled = { ...FLOW, install: '---\ndependsOn: [capture]\n---\ninstall' };
    const result = await run();
    expect(result.outcome).toBe(RunOutcome.Failed);
    expect(result.failure?.code).toBe(ErrorCodes.AgentOrchestratorTaskGraph);
    expect(result.failure?.message).not.toContain('wait on each other');
    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'orchestrator task graph rejected',
      { reason: 'unorderable' },
    );
    expect(ran).toEqual([]);
  });

  it('fails a run whose frontmatter leaves nothing to queue, without naming a planning step', async () => {
    const result = await run(['install', 'logs', 'capture', 'report']);
    expect(result.outcome).toBe(RunOutcome.Failed);
    expect(result.failure?.code).toBe(ErrorCodes.AgentOrchestratorHollowRun);
    expect(result.failure?.message).not.toContain('planning step');
    expect(ran).toEqual([]);
  });

  it('keeps the planner of a bundled flow that has a planner prompt', async () => {
    bundled = { ...FLOW, plan: PLANNER };
    const result = await run();
    expect(result.outcome).toBe(RunOutcome.Success);
    expect(ran).toEqual(['seed', 'install', 'report']);
    expect(seeded()).toMatchObject({ source: 'planner' });
  });

  it('fails the run, and reports it, when the bundle fails to load', async () => {
    bundleFails = true;
    const result = await run();
    expect(result.outcome).toBe(RunOutcome.Failed);
    expect(result.failure?.code).toBe(ErrorCodes.AgentOrchestratorNoPlanner);
    expect(ran).toEqual([]);
    expect(analytics.captureException).toHaveBeenCalledWith(expect.any(Error), {
      step: 'orchestrator_bundled_prompts',
    });
  });

  it('reports the first model request only once the user has answered a notice', async () => {
    const order: string[] = [];
    seededTasks = true;
    notice = { title: 'Connect your data sources' };
    emit = vi.fn((event: { kind: string }) => order.push(event.kind));
    interaction = {
      taskNotice: () => {
        order.push('notice');
        return Promise.resolve(true);
      },
    };

    await run();

    expect(order.filter((k) => k === 'notice' || k === 'inference')).toEqual([
      'notice',
      'inference',
    ]);
  });

  it('fails a program that bundles no prompts with the same code', async () => {
    bundled = undefined;
    const result = await run();
    expect(result.outcome).toBe(RunOutcome.Failed);
    expect(result.failure?.code).toBe(ErrorCodes.AgentOrchestratorNoPlanner);
    expect(result.failure?.message).not.toContain('seed');
    expect(ran).toEqual([]);
  });
});
