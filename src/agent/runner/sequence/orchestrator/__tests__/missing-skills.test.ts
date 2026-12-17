/** What a run does when the menu cannot supply a skill: the reference skill, or one a task names. */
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
  fetchSkillMenu: () => Promise.resolve(menu),
}));
let installCalls: Array<{ skillId: string; skillsRoot?: string }> = [];
vi.mock('@shared/skill-install', async (importActual) => ({
  ...(await importActual<typeof import('@shared/skill-install')>()),
  installSkillById: (
    skillId: string,
    _dir: string,
    _url: string,
    options?: { skillsRoot?: string },
  ) => {
    installCalls.push({ skillId, skillsRoot: options?.skillsRoot });
    return Promise.resolve(installResult);
  },
}));
vi.mock('../../../switchboard', async () => {
  const { VALID_MODELS } = await import('../../../switchboard/models');
  return {
    resolveHarness: () => ({ harness: 'pi', model: [...VALID_MODELS][0] }),
    getHarness: () => ({ runTask: (inputs: unknown) => harnessRun(inputs) }),
  };
});
import type { InstallSkillResult } from '@shared/skill-install';
import { ErrorCodes } from '@shared/errors';
import { analytics } from '@utils/analytics';
import { RunOutcome } from '../../../shared/types';
import {
  TRIAGE_CAP_MESSAGE,
  type DecisionTriage,
  type TriageProvider,
} from '@agent/triage-classifier';
import { runOrchestrator } from '../orchestrator-runner';
import type { SequenceContext } from '../../../shared/types';
import type { QueueStore } from '../queue';

const REPORT = '---\nsink: true\ndependsOn: [install]\n---\nreport';
const flowNaming = (skill?: string): Record<string, string> => ({
  install: `---\n${
    skill ? `skills: [${skill}]\n` : ''
  }dependsOn: []\n---\ninstall`,
  report: REPORT,
});

const entry = (id: string, rest: object = {}) => ({
  id,
  name: id,
  family: id,
  downloadUrl: `https://skills.test/${id}.zip`,
  ...rest,
});
const MENU = {
  categories: {
    skills: [
      entry('kept-skill'),
      entry('integration-nextjs', {
        family: 'integration',
        tags: ['framework:nextjs', 'default'],
      }),
    ],
  },
};

type Inputs = {
  prompt: string;
  emit: (event: { kind: 'handoff'; text: string }) => void;
  analyticsProperties: { task_type: string; task_id?: string };
  orchestrator: { store: QueueStore };
};

let menu: typeof MENU | null = MENU;
let installResult: InstallSkillResult = { kind: 'ok', path: 'skills/x' };
let prompts: Record<string, string> = flowNaming();
let receivedPrompts: Record<string, string> = {};

/** The fake harness: a planner queues install then report, and every task completes. */
function harnessRun(raw: unknown) {
  const inputs = raw as Inputs;
  const { store } = inputs.orchestrator;
  const type = inputs.analyticsProperties.task_type;
  receivedPrompts[type] = inputs.prompt;
  if (type === 'seed') {
    const install = store.enqueue({ type: 'install' });
    store.enqueue({ type: 'report', dependsOn: [install.id] });
  } else {
    if (type === 'report') inputs.emit({ kind: 'handoff', text: '# Report' });
    store.complete(inputs.analyticsProperties.task_id as string);
  }
  return Promise.resolve({ kind: 'success' as const });
}

describe('a skill the menu cannot supply', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'missing-skills-'));
    menu = MENU;
    installResult = { kind: 'ok', path: 'skills/x' };
    prompts = flowNaming();
    installCalls = [];
    receivedPrompts = {};
    vi.mocked(analytics.wizardCapture).mockClear();
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (
    integration?: string,
    optionalTaskSkills?: Readonly<Record<string, readonly string[]>>,
    triageProvider?: TriageProvider,
  ) =>
    runOrchestrator({
      config: {
        programId: 'flow',
        run: { optionalTaskSkills },
        wizardFlags: {},
        wizardFlagPayloads: {},
        switchboard: {
          program: 'flow',
          binding: { sequence: 'orchestrator', harness: 'pi' },
          flags: {},
        } as never,
        agentPrompts: () => Promise.resolve(prompts),
        matchKeys: () => (integration ? { framework: [integration] } : {}),
      },
      input: { installDir: dir, flags: { ci: true } },
      boot: {
        skillsBaseUrl: 'https://skills.test',
        wizardFlags: {},
        triageProvider,
        credentials: {
          projectId: 1,
          projectApiKey: 'phc_test',
          host: {
            apiHost: 'https://us.posthog.test',
            appHost: 'https://us.posthog.test',
          },
        },
      },
      emit: vi.fn(),
      interaction: undefined,
    } as unknown as SequenceContext);

  it('goes on without the reference skill and sends an event', async () => {
    installResult = { kind: 'download-failed', message: 'boom' };
    const result = await run('nextjs');
    expect(result.outcome).toBe(RunOutcome.Success);
    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'orchestrator reference skill unavailable',
      {
        skill: 'integration-nextjs',
        reason: 'download-failed',
        framework: 'nextjs',
      },
    );
  });

  it('says to run the latest wizard when a prompt names a skill the menu no longer has', async () => {
    prompts = flowNaming('gone-skill');
    const result = await run();
    expect(result.outcome).toBe(RunOutcome.Failed);
    expect(result.failure?.message).toContain('npx @posthog/wizard@latest');
    expect(result.failure?.message).not.toContain('failed to download');
  });

  it.each([
    [
      'the menu did not load',
      () => {
        menu = null;
        prompts = flowNaming('gone-skill');
      },
    ],
    [
      'the menu has the family and the run has no framework',
      () => {
        prompts = flowNaming('integration');
      },
    ],
  ])('keeps the message that asks to try again when %s', async (_, arrange) => {
    arrange();
    const result = await run();
    expect(result.outcome).toBe(RunOutcome.Failed);
    expect(result.failure?.message).toContain('failed to download');
    expect(result.failure?.message).not.toContain('@posthog/wizard@latest');
  });

  it('pre-installs optionalTaskSkills into the run cache and falls back cleanly on failure', async () => {
    installResult = {
      kind: 'ok',
      path: '.posthog-wizard-cache/skills/ai-observability-openai-node',
    };
    const ok = await run(undefined, {
      install: ['ai-observability-openai-node'],
    });
    expect(ok.outcome).toBe(RunOutcome.Success);
    expect(installCalls).toEqual([
      {
        skillId: 'ai-observability-openai-node',
        skillsRoot: '.posthog-wizard-cache/skills',
      },
    ]);
    expect(receivedPrompts.install).toContain(
      '`.posthog-wizard-cache/skills/ai-observability-openai-node/SKILL.md`',
    );
    expect(receivedPrompts.report).not.toContain(
      'Your task instructions are at',
    );

    receivedPrompts = {};
    installResult = { kind: 'download-failed', message: 'boom' };
    const fallback = await run(undefined, {
      install: ['ai-observability-openai-node'],
    });
    expect(fallback.outcome).toBe(RunOutcome.Success);
    expect(receivedPrompts.install).not.toContain(
      'Your task instructions are at',
    );
  });

  it('aborts with TRIAGE_CAP_MESSAGE when reference or task skill installs exhaust the decision budget', async () => {
    const spent: DecisionTriage = {
      classify: vi.fn(),
      exhausted: () => true,
      usage: () => ({ questions: 0, requests: 0, inputTokens: 0 }),
    };

    const refCap = await run('nextjs', undefined, spent);
    expect(refCap.outcome).toBe(RunOutcome.Failed);
    expect(refCap.failure?.code).toBe(ErrorCodes.AgentDecisionCap);
    expect(refCap.failure?.message).toBe(TRIAGE_CAP_MESSAGE);

    prompts = flowNaming('kept-skill');
    const taskCap = await run(undefined, undefined, spent);
    expect(taskCap.outcome).toBe(RunOutcome.Failed);
    expect(taskCap.failure?.code).toBe(ErrorCodes.AgentDecisionCap);
    expect(taskCap.failure?.message).toBe(TRIAGE_CAP_MESSAGE);
  });
});
