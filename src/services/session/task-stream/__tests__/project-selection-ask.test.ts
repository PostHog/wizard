import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  createProjectSelectionAsk,
  DEFAULT_PROJECT_PICK_TIMEOUT_SECONDS,
  projectPickTimeoutSeconds,
} from '../project-selection-ask';
import { buildSession } from '../../wizard-session';
import { HostResolution } from '@shared/host-resolution';
import { Integration } from '@shared/constants';
import { currentCredentials } from '@shared/oauth-session';
import type { ProjectSelection } from '@services/project-discovery';

vi.mock('@shared/oauth-session', async (original) => ({
  ...(await original<typeof import('@shared/oauth-session')>()),
  currentCredentials: vi.fn(),
}));

const RUN_ID = '019edb1a-cce4-4000-8f6d-682061862da9';
const URL = `https://eu.posthog.com/api/projects/42/wizard/runs/${RUN_ID}/project_selection/`;

const SELECTION: ProjectSelection = {
  repoType: 'monorepo',
  workspaceTool: 'pnpm',
  isDiscoveryComplete: true,
  selectedProjectPath: 'apps/web',
  projects: [
    {
      path: '.',
      eligible: false,
      exclusionReason: 'workspace-root',
      exclusionLabel: 'workspace root',
      isMainApp: false,
    },
    {
      path: 'apps/web',
      framework: Integration.nextjs,
      frameworkName: 'Next.js',
      eligible: true,
      isMainApp: true,
    },
    {
      path: 'apps/api',
      framework: Integration.javascriptNode,
      frameworkName: 'Node.js',
      eligible: true,
      isMainApp: false,
    },
  ],
};

type Reply = { status: number; body?: unknown } | Error;

/** An ask whose requests are answered in order, on a clock the test moves by sleeping. */
function setup(replies: Reply[], timeoutSeconds?: number) {
  const session = buildSession({ installDir: '/synthetic/repo', ci: true });
  session.credentials = {
    accessToken: 'pha_test',
    projectApiKey: 'phc_unused',
    projectId: 42,
    host: HostResolution.fromApiHost('https://eu.posthog.com'),
  };
  let clock = 0;
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(() => {
    const reply = replies.shift();
    if (!reply) return Promise.reject(new Error('no reply left'));
    if (reply instanceof Error) return Promise.reject(reply);
    return Promise.resolve(
      new Response(JSON.stringify(reply.body ?? {}), { status: reply.status }),
    );
  });
  const sleep = vi.fn((ms: number) => {
    clock += ms;
    return Promise.resolve();
  });
  const onAsked = vi.fn();
  const ask = createProjectSelectionAsk({
    runId: RUN_ID,
    getSession: () => session,
    timeoutSeconds,
    onAsked,
    fetchImpl,
    sleep,
    now: () => clock,
  });
  const controller = new AbortController();
  const run = () =>
    ask(
      { programId: 'posthog-integration', projectSelection: SELECTION },
      { signal: controller.signal },
    );
  const requests = () =>
    fetchImpl.mock.calls.map(([url, init]) => ({
      url,
      method: init?.method,
      body: init?.body ? (JSON.parse(init.body as string) as unknown) : null,
      authorization: (init?.headers as Record<string, string>).Authorization,
    }));
  return { session, run, requests, sleep, onAsked, controller };
}

const pending = { status: 200, body: { status: 'pending' } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(currentCredentials).mockImplementation((fallback) =>
    Promise.resolve(fallback),
  );
});

describe('a cloud run asks for its project', () => {
  it('asks with the options, the default and the wait, then polls every 3 seconds until the app answers', async () => {
    const { run, requests, sleep, onAsked } = setup([
      pending,
      pending,
      {
        status: 200,
        body: { status: 'answered', selected_project: 'apps/api' },
      },
    ]);

    await expect(run()).resolves.toBe('apps/api');

    expect(requests().map((request) => request.method)).toEqual([
      'PUT',
      'GET',
      'GET',
    ]);
    expect(requests()[0]).toEqual({
      url: URL,
      method: 'PUT',
      authorization: 'Bearer pha_test',
      body: {
        program_id: 'posthog-integration',
        // The default leads; an option that is not eligible keeps its reason.
        projects: [
          {
            path: 'apps/web',
            framework: 'nextjs',
            framework_name: 'Next.js',
            eligible: true,
            exclusion_reason: null,
            is_main_app: true,
          },
          {
            path: '.',
            framework: null,
            framework_name: null,
            eligible: false,
            exclusion_reason: 'workspace-root',
            is_main_app: false,
          },
          {
            path: 'apps/api',
            framework: 'javascript_node',
            framework_name: 'Node.js',
            eligible: true,
            exclusion_reason: null,
            is_main_app: false,
          },
        ],
        default_project: 'apps/web',
        timeout_seconds: DEFAULT_PROJECT_PICK_TIMEOUT_SECONDS,
      },
    });
    expect(requests()[1].url).toBe(URL);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([3000, 3000]);
    expect(onAsked).toHaveBeenCalledWith(DEFAULT_PROJECT_PICK_TIMEOUT_SECONDS);
  });

  it('takes the default when the question expires', async () => {
    const { run } = setup([
      pending,
      { status: 200, body: { status: 'expired' } },
    ]);
    await expect(run()).resolves.toBeNull();
  });

  it('takes the default after its own wait, however long the server keeps the question', async () => {
    const replies = Array.from({ length: 10 }, () => pending);
    const { run, requests } = setup(replies, 6);
    await expect(run()).resolves.toBeNull();
    // Asked, then polled at 3 and 6 seconds, where the wait ends.
    expect(requests().map((request) => request.method)).toEqual([
      'PUT',
      'GET',
      'GET',
    ]);
    expect(requests()[0].body).toMatchObject({ timeout_seconds: 6 });
  });

  it.each([
    ['an older PostHog that has no such route', { status: 404 }],
    ['a run that is no longer active', { status: 409 }],
    ['a token the row refuses', { status: 403 }],
    ['a server error', { status: 500 }],
    ['a request that never arrives', new Error('network down')],
  ])(
    'takes the default when the ask fails on %s, and never throws',
    async (_case, reply) => {
      const { run, requests, onAsked } = setup([reply]);
      await expect(run()).resolves.toBeNull();
      expect(onAsked).not.toHaveBeenCalled();
      // A failed ask is not retried and nothing is polled.
      expect(requests()).toHaveLength(1);
    },
  );

  it.each([
    ['the rate limit it shares with the app', { status: 429 }],
    ['a server error', { status: 503 }],
    ['a request that never arrives', new Error('network down')],
  ])(
    'keeps polling through %s, and takes the answer that follows',
    async (_case, reply) => {
      const { run, requests } = setup([
        pending,
        reply,
        reply,
        {
          status: 200,
          body: { status: 'answered', selected_project: 'apps/api' },
        },
      ]);
      await expect(run()).resolves.toBe('apps/api');
      expect(requests().map((request) => request.method)).toEqual([
        'PUT',
        'GET',
        'GET',
        'GET',
      ]);
    },
  );

  it('takes the default only at its own wait when every poll fails', async () => {
    const replies: Reply[] = [
      pending,
      ...Array.from({ length: 10 }, () => ({ status: 429 })),
    ];
    const { run, requests } = setup(replies, 9);
    await expect(run()).resolves.toBeNull();
    // Polled at 3, 6 and 9 seconds, then read once more where the wait ends.
    expect(requests()).toHaveLength(5);
  });

  it('reads once more where its wait ends, so an answer the failed polls missed still counts', async () => {
    const { run, requests } = setup(
      [
        pending,
        { status: 429 },
        { status: 429 },
        {
          status: 200,
          body: { status: 'answered', selected_project: 'apps/api' },
        },
      ],
      6,
    );
    await expect(run()).resolves.toBe('apps/api');
    expect(requests().map((request) => request.method)).toEqual([
      'PUT',
      'GET',
      'GET',
      'GET',
    ]);
  });

  it('asks nothing with a personal API key, which the run row refuses', async () => {
    const { run, requests, session } = setup([pending]);
    if (session.credentials) session.credentials.accessToken = 'phx_personal';
    await expect(run()).resolves.toBeNull();
    expect(requests()).toEqual([]);
  });

  it('takes the default for an answer that is not an eligible project', async () => {
    for (const selected of ['.', 'apps/unknown', null]) {
      const { run } = setup([
        {
          status: 200,
          body: { status: 'answered', selected_project: selected },
        },
      ]);
      await expect(run()).resolves.toBeNull();
    }
  });

  it('stops waiting when the run is cancelled', async () => {
    const { run, sleep, controller, requests } = setup([pending, pending]);
    sleep.mockImplementationOnce(() => {
      controller.abort();
      return Promise.resolve();
    });
    await expect(run()).resolves.toBeNull();
    expect(requests()).toHaveLength(1);
  });

  it('asks nothing with no login', async () => {
    const loggedOut = setup([pending]);
    loggedOut.session.credentials = null;
    await expect(loggedOut.run()).resolves.toBeNull();
    expect(loggedOut.requests()).toEqual([]);
  });
});

describe('the wait for a pick', () => {
  it('is 300 seconds unless set, and never longer than the server keeps a question open', () => {
    expect(projectPickTimeoutSeconds(undefined)).toBe(300);
    expect(projectPickTimeoutSeconds('not a number')).toBe(300);
    expect(projectPickTimeoutSeconds(0)).toBe(300);
    expect(projectPickTimeoutSeconds(-5)).toBe(300);
    expect(projectPickTimeoutSeconds(45)).toBe(45);
    expect(projectPickTimeoutSeconds('120')).toBe(120);
    expect(projectPickTimeoutSeconds(5000)).toBe(900);
  });
});
