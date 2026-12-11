/** Coverage for trait-skills installation and orchestrator SDK trait skill wiring. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { zipSync } from 'fflate';
import type { SkillEntry } from '@shared/skill-menu';

let yaraScanResult: string | null = null;
let yaraRejectOnlySdk = false;
const seenProviders: unknown[] = [];

vi.mock('@utils/analytics', () => ({
  analytics: {
    wizardCapture: vi.fn(),
    setTag: vi.fn(),
    capture: vi.fn(),
    captureException: vi.fn(),
  },
}));
vi.mock('@utils/debug', () => ({
  logToFile: vi.fn(),
}));
vi.mock('@agent/yara-hooks', async (importActual) => ({
  ...(await importActual<typeof import('@agent/yara-hooks')>()),
  scanInstalledSkill: (dir: string, triageProvider?: unknown) => {
    seenProviders.push(triageProvider);
    if (yaraRejectOnlySdk && !dir.includes('sdk-posthog-node-v5')) {
      return Promise.resolve(null);
    }
    return Promise.resolve(yaraScanResult);
  },
}));
vi.mock('../../../switchboard', async () => {
  const { VALID_MODELS } = await import('../../../switchboard/models');
  return {
    resolveHarness: () => ({ harness: 'pi', model: [...VALID_MODELS][0] }),
    getHarness: () => ({ runTask: (inputs: unknown) => harnessRun(inputs) }),
  };
});

import { analytics } from '@utils/analytics';
import { RunOutcome, type SequenceContext } from '../../../shared/types';
import { installTraitSkills } from '../../../shared/trait-skills';
import { runOrchestrator } from '../orchestrator-runner';
import type { QueueStore } from '../queue';

const entry = (id: string, rest: Partial<SkillEntry> = {}): SkillEntry => ({
  id,
  name: id,
  family: id,
  downloadUrl: `https://skills.test/${id}.zip`,
  ...rest,
});

const sdkZip = zipSync({
  'SKILL.md': new TextEncoder().encode('# PostHog Node 5.x\nKeep 5.x.\n'),
  'references/v5/api-notes.md': new TextEncoder().encode(
    '# posthog-node 5.x API notes\n',
  ),
});

const apiNotesPath = path.join(
  '.claude',
  'skills',
  'sdk-posthog-node-v5',
  'references',
  'v5',
  'api-notes.md',
);

type TaskInputs = {
  prompt?: string;
  analyticsProperties: { task_type: string; task_id?: string };
  orchestrator: { store: QueueStore };
};

let seenTaskPrompt = '';

function harnessRun(raw: unknown) {
  const inputs = raw as TaskInputs;
  const { store } = inputs.orchestrator;
  const type = inputs.analyticsProperties.task_type;
  if (type === 'seed') {
    store.enqueue({ type: 'install' });
  } else {
    seenTaskPrompt = inputs.prompt ?? '';
    store.complete(inputs.analyticsProperties.task_id as string);
  }
  return Promise.resolve({ kind: 'success' as const });
}

function mockMenuAndZip(zip: Uint8Array = sdkZip) {
  const menu = {
    categories: {
      skills: [
        entry('integration-nextjs', {
          family: 'integration',
          tags: ['framework:nextjs', 'default'],
        }),
        entry('install-deps', {
          family: 'install-deps',
          tags: ['framework:nextjs', 'default'],
        }),
      ],
      'sdk/posthog-node': [
        entry('sdk-posthog-node-v5', {
          family: 'sdk-posthog-node',
          tags: ['posthogSdks:posthog-node@4', 'posthogSdks:posthog-node@5'],
        }),
        entry('sdk-posthog-node-v6', {
          family: 'sdk-posthog-node',
          tags: ['posthogSdks:posthog-node@6', 'default'],
        }),
      ],
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn((target: string | URL | Request) => {
      const url = typeof target === 'string' ? target : target.toString();
      if (url.endsWith('/skill-menu.json')) {
        return Promise.resolve(
          new Response(JSON.stringify(menu), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(new Response(zip, { status: 200 }));
    }),
  );
  return Object.values(menu.categories).flat();
}

describe('installTraitSkills', () => {
  let dir = '';

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trait-skills-'));
    yaraScanResult = null;
    seenProviders.length = 0;
    vi.mocked(analytics.wizardCapture).mockClear();
    vi.mocked(analytics.setTag).mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('forwards triageProvider and fails open on YARA rejection', async () => {
    const entries = mockMenuAndZip();
    const provider = { name: 'mock-provider' } as never;
    yaraScanResult = 'poisoned: prompt-injection';

    const result = await installTraitSkills({
      entries,
      matchKeys: { posthogSdks: ['posthog-node@5'] },
      installDir: dir,
      triageProvider: provider,
      reportTelemetry: true,
    });

    expect(result).toEqual({ paths: [], apiNotesPaths: [], aborted: false });
    expect(seenProviders).toEqual([provider]);
    expect(analytics.setTag).not.toHaveBeenCalledWith(
      'sdk_skills',
      expect.anything(),
    );
    expect(analytics.setTag).toHaveBeenCalledWith(
      'sdk_non_default_major',
      false,
    );
    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'sdk skills resolved',
      {
        resolved_sdk_skill_ids: [],
        non_default_sdk_skill_ids: [],
        failed_sdk_skill_ids: ['sdk-posthog-node-v5'],
        unmatched_sdks: [],
      },
    );
  });

  it('reports default skills and unmatched_sdks with sdk_skills tags when telemetry is allowed', async () => {
    const entries = mockMenuAndZip();

    const result = await installTraitSkills({
      entries,
      matchKeys: { posthogSdks: ['posthog-node@6', 'rubygems:posthog-ruby@3'] },
      installDir: dir,
      triageProvider: undefined,
      reportTelemetry: true,
    });

    expect(result.aborted).toBe(false);
    expect(analytics.setTag).toHaveBeenCalledWith(
      'sdk_skills',
      'sdk-posthog-node-v6',
    );
    expect(analytics.setTag).toHaveBeenCalledWith(
      'sdk_non_default_major',
      false,
    );
    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'sdk skills resolved',
      {
        resolved_sdk_skill_ids: ['sdk-posthog-node-v6'],
        non_default_sdk_skill_ids: [],
        failed_sdk_skill_ids: [],
        unmatched_sdks: ['rubygems:posthog-ruby@3'],
      },
    );
  });

  it('emits neither sdk skills resolved nor SDK tags when reportTelemetry is false', async () => {
    const entries = mockMenuAndZip();

    const result = await installTraitSkills({
      entries,
      matchKeys: { posthogSdks: ['posthog-node@5', 'rubygems:posthog-ruby@3'] },
      installDir: dir,
      triageProvider: undefined,
      reportTelemetry: false,
    });

    expect(result.paths).toHaveLength(1);
    expect(analytics.setTag).not.toHaveBeenCalled();
    expect(analytics.wizardCapture).not.toHaveBeenCalledWith(
      'sdk skills resolved',
      expect.anything(),
    );
  });

  it('returns the api-notes.md each installed skill ships under references/', async () => {
    const entries = mockMenuAndZip();

    const result = await installTraitSkills({
      entries,
      matchKeys: { posthogSdks: ['posthog-node@5'] },
      installDir: dir,
      triageProvider: undefined,
    });

    expect(result.apiNotesPaths).toEqual([apiNotesPath]);
    expect(fs.existsSync(path.join(dir, apiNotesPath))).toBe(true);
  });

  it.each([
    ['no references folder', {}],
    [
      'a variant folder with other references',
      { 'references/v5/migration.md': new TextEncoder().encode('# 4 to 5\n') },
    ],
  ])('returns no api-notes path when the skill ships %s', async (_, extra) => {
    const entries = mockMenuAndZip(
      zipSync({
        'SKILL.md': new TextEncoder().encode('# PostHog Node 5.x\n'),
        ...extra,
      }),
    );

    const result = await installTraitSkills({
      entries,
      matchKeys: { posthogSdks: ['posthog-node@5'] },
      installDir: dir,
      triageProvider: undefined,
    });

    expect(result.paths).toHaveLength(1);
    expect(result.apiNotesPaths).toEqual([]);
  });

  it('returns aborted when signal is already aborted', async () => {
    const entries = mockMenuAndZip();
    const ac = new AbortController();
    ac.abort();

    const aborted = await installTraitSkills({
      entries,
      matchKeys: { posthogSdks: ['posthog-node@5'] },
      installDir: dir,
      triageProvider: undefined,
      signal: ac.signal,
    });
    expect(aborted).toEqual({ paths: [], apiNotesPaths: [], aborted: true });
  });
});

describe('runOrchestrator with trait SDK skills', () => {
  let dir = '';

  const makeContext = (orchProvider: unknown) =>
    ({
      config: {
        programId: 'flow',
        run: { integrationLabel: 'flow' },
        wizardFlags: {},
        wizardFlagPayloads: {},
        switchboard: {
          program: 'flow',
          binding: { sequence: 'orchestrator', harness: 'pi' },
          flags: {},
        } as never,
        agentPrompts: () =>
          Promise.resolve({
            seed: '---\nseed: true\n---\nseed',
            install: '---\nskills: [install-deps]\nsink: true\n---\ninstall',
          }),
        matchKeys: () => ({
          framework: ['nextjs'],
          posthogSdks: ['posthog-node@5'],
        }),
        reportDiscoveryTelemetry: () => true,
      },
      input: { installDir: dir, flags: { ci: true } },
      boot: {
        skillsBaseUrl: 'https://skills.test',
        wizardFlags: {},
        triageProvider: orchProvider,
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

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-trait-skills-'));
    yaraScanResult = null;
    yaraRejectOnlySdk = false;
    seenProviders.length = 0;
    seenTaskPrompt = '';
    vi.mocked(analytics.wizardCapture).mockClear();
    vi.mocked(analytics.setTag).mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('installs matching SDK trait skills into .claude/skills, forwards triageProvider, and injects sdkSkillPaths into task prompts', async () => {
    mockMenuAndZip();
    const orchProvider = { name: 'orch-triage-provider' } as never;

    const result = await runOrchestrator(makeContext(orchProvider));

    expect(result.outcome).toBe(RunOutcome.Success);
    expect(seenProviders).toContain(orchProvider);
    expect(seenTaskPrompt).toContain(
      path.join('.claude', 'skills', 'sdk-posthog-node-v5', 'SKILL.md'),
    );
    expect(seenTaskPrompt).toContain(apiNotesPath);
    expect(analytics.setTag).toHaveBeenCalledWith(
      'sdk_skills',
      'sdk-posthog-node-v5',
    );
    expect(analytics.setTag).toHaveBeenCalledWith(
      'sdk_non_default_major',
      true,
    );
    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'sdk skills resolved',
      {
        resolved_sdk_skill_ids: ['sdk-posthog-node-v5'],
        non_default_sdk_skill_ids: ['sdk-posthog-node-v5'],
        failed_sdk_skill_ids: [],
        unmatched_sdks: [],
      },
    );
  });

  it('continues the run without sdkSkillPaths when a matched SDK trait skill fails to install', async () => {
    mockMenuAndZip();
    yaraScanResult = 'poisoned: prompt-injection';
    yaraRejectOnlySdk = true;

    const result = await runOrchestrator(makeContext(undefined));

    expect(result.outcome).toBe(RunOutcome.Success);
    expect(seenTaskPrompt).not.toContain('sdk-posthog-node-v5');
  });
});
