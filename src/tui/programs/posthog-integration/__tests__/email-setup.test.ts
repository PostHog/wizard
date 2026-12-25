import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { HostResolution } from '@shared/host-resolution';
import type { ApiUser } from '@shared/api';
import { WizardStore } from '@tui/store';
import { buildSession, RunOutcome } from '@programs';
import { setTrait } from '@services/project-discovery';
import { WizardReadiness } from '@shared/health-checks/readiness';
import { ServiceHealthStatus } from '@shared/health-checks/types';
import { analytics } from '@utils/analytics';
import { resetOAuthSession } from '@shared/oauth-session';
import type {
  AgentProgress,
  PromptContext,
  RunConfig,
  RunInput,
  RunResult,
} from '@agent/types';
import { ErrorCodes } from '@shared/errors';
import { getExitLine } from '@tui/exit-line';
import { guideEmailSetup } from '../email-setup';

const snapshot = {
  tasks: [],
  statusMessages: [],
  usage: {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
  },
};

const runAgent = vi.hoisted(() =>
  vi.fn(
    (
      { run }: RunConfig,
      input: RunInput,
      options?: { onProgress?: (event: AgentProgress) => void },
    ): Promise<RunResult> => {
      options?.onProgress?.({
        kind: 'status',
        message: 'Moving the welcome email',
      });
      writeFileSync(
        join(input.installDir, run.reportFile),
        `Followed ${input.skillId ?? 'missing skill'} for project ${
          input.credentials.projectId
        }`,
      );
      return Promise.resolve({ outcome: RunOutcome.Success, snapshot });
    },
  ),
);

vi.mock('@agent', async (original) => ({
  ...(await original()),
  runAgent,
}));

const mx = vi.hoisted(() => new Map<string, string[]>());
vi.mock(import('node:dns/promises'), async (original) => ({
  ...(await original()),
  resolveMx: (domain: string) => {
    const hosts = mx.get(domain);
    return hosts
      ? Promise.resolve(hosts.map((exchange) => ({ exchange, priority: 1 })))
      : Promise.reject(new Error('ENOTFOUND'));
  },
}));

const offer = {
  providers: ['Resend'] as ['Resend'],
  workflowsUrl: 'https://eu.posthog.com/project/42/workflows?source=wizard_cli',
};

function start(
  email = 'test@gmail.com',
  verified = true,
  status = 202,
  code = '',
  provider: 'Resend' | 'AwsSes' = 'Resend',
) {
  vi.stubEnv('POSTHOG_WIZARD_NO_TELEMETRY', '1');
  const store = new WizardStore();
  const app = mkdtempSync(join(tmpdir(), 'email-setup-'));
  apps.push(app);
  store.launch(buildSession({ installDir: app }));
  store.setDetectionComplete();
  store.setReadinessResult({
    decision: WizardReadiness.Yes,
    health: { skillsOrigin: { status: ServiceHealthStatus.Healthy } },
    reasons: [],
  });
  setTrait(
    store.sessions.readyContext(),
    store.session.runProject,
    'emailProviders',
    [provider],
    'static',
  );
  store.setApiUser({
    organization: { is_ai_data_processing_approved: true },
    email,
    is_email_verified: verified,
    distinct_id: 'fixture',
  } as ApiUser);
  store.setCredentials({
    host: HostResolution.fromApiHost('https://eu.posthog.com'),
    projectId: 42,
    accessToken: 'fixture',
    projectApiKey: 'public',
  });
  const sent: Request[] = [];
  vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => {
    const [url, init] = args;
    const request = new Request(url, init);
    if (!request.url.includes('messaging/send'))
      throw new Error('unexpected request');
    sent.push(request);
    return Promise.resolve(
      Response.json(
        status === 202
          ? { message_id: 'test-id', replayed: false }
          : { type: 'invalid_request', code },
        { status },
      ),
    );
  });
  const controller = new AbortController();
  const done = guideEmailSetup(
    store,
    { ...offer, providers: [provider] },
    controller.signal,
  );
  const question = async () => {
    await store.waitUntil(
      (view) =>
        view.session.pendingQuestion !== null || view.emailProviderOfferDone,
    );
    const pending = store.session.pendingQuestion;
    if (!pending) throw new Error('The guide exited before the question');
    return pending.questions[0];
  };
  const answer = async (value: string) => {
    const q = await question();
    if (q.kind === 'single')
      expect(q.options?.map((o) => o.value)).toContain(value);
    store.resolvePendingQuestion({ [q.id]: value });
  };
  const report = () =>
    readFileSync(join(app, 'posthog-migrate-email-resend-report.md'), 'utf8');
  const written = () => readdirSync(app);
  return {
    sent,
    done,
    question,
    answer,
    store,
    controller,
    report,
    written,
    app,
  };
}

const apps: string[] = [];

afterEach(() => {
  for (const app of apps.splice(0)) rmSync(app, { recursive: true });
  runAgent.mockClear();
  resetOAuthSession();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  mx.clear();
  vi.unstubAllGlobals();
});

it('queues one project-bound message only after confirmation and links to the inbox', async () => {
  const { sent, done, question, answer, written } = start();
  await answer('test');
  expect((await question()).prompt).toContain(
    'https://eu.posthog.com/project/42/settings/environment-secret-api-keys',
  );
  await answer('ready');
  expect(await question()).toMatchObject({ kind: 'text', sensitive: true });
  await answer('phs_fixture');
  expect((await question()).prompt).toContain('test@gmail.com');
  expect(sent).toHaveLength(0);
  await answer('send');
  expect(await question()).toMatchObject({
    prompt: expect.stringContaining(
      'https://mail.google.com/mail/u/?authuser=test%40gmail.com#search/subject%3A%22Your%20PostHog%20test%20email%22',
    ),
    sensitive: true,
  });
  expect(sent).toHaveLength(1);
  const [request] = sent;
  expect(request.url).toBe(
    'https://eu.posthog.com/api/projects/42/messaging/send/email/',
  );
  expect(request.redirect).toBe('error');
  expect(request.headers.get('Idempotency-Key')).toBeTruthy();
  expect(request.headers.get('Authorization')).toBe('Bearer phs_fixture');
  expect(request.headers.get('X-PostHog-Integration')).toMatch(
    /^posthog-wizard\/\d/,
  );
  expect(await request.json()).toEqual({
    to: 'test@gmail.com',
    template_key: 'posthog-wizard-test',
    subject: 'Your PostHog test email',
    text: expect.any(String),
  });
  await answer('received');
  expect((await question()).prompt).toContain('Resend');
  await answer('finish');
  await done;
  expect(written()).toEqual([]);
});

it.each(['direct', 'after receipt'])(
  'starts the Resend migration only by choice (%s)',
  async (route) => {
    const { sent, done, answer, question, store, report, app } = start();
    const checklist = join(app, 'posthog-migrate-email-resend-report.md');
    if (route === 'after receipt') {
      await answer('test');
      await answer('ready');
      await answer('phs_fixture');
      await answer('send');
      await answer('received');
    }
    await answer('move');
    expect((await question()).prompt).toContain(
      `Review the changes and the checklist in ${checklist}`,
    );
    expect(store.currentStage?.stage).toBe('Moving the welcome email');
    await answer('finish');
    await done;
    expect(report()).toBe('Followed migrate-email-resend for project 42');
    expect(getExitLine(store)).toContain(checklist);
    const config = runAgent.mock.lastCall?.[0];
    expect(config?.disallowedTools).toContain(
      'mcp__wizard-tools__set_env_values',
    );
    expect(config?.posthogTools).toEqual([]);
    expect(config?.subagentPosthogTools ?? []).toEqual([]);
    const prompt = config?.run.customPrompt?.({} as PromptContext);
    expect(prompt).toContain('PostHog MCP is not available');
    expect(prompt).toContain(
      'https://eu.posthog.com/project/42/workflows?source=wizard_cli',
    );
    expect(sent).toHaveLength(route === 'direct' ? 0 : 1);
  },
);

it('names the checklist relative to where the Wizard runs', async () => {
  const { done, answer, question, store, app } = start();
  vi.spyOn(process, 'cwd').mockReturnValue(dirname(app));
  const checklist = `./${basename(app)}/posthog-migrate-email-resend-report.md`;
  await answer('move');
  expect((await question()).prompt).toContain(checklist);
  await answer('finish');
  await done;
  expect(getExitLine(store)).toContain(checklist);
});

it('does not start the migration when the checklist path is a link', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'email-setup-outside-'));
  apps.push(outside);
  writeFileSync(join(outside, 'notes.md'), 'keep');
  const { done, answer, question, store, app } = start();
  symlinkSync(
    join(outside, 'notes.md'),
    join(app, 'posthog-migrate-email-resend-report.md'),
  );
  await answer('move');
  expect((await question()).prompt).toContain('is not a regular file');
  await answer('finish');
  await done;
  expect(readFileSync(join(outside, 'notes.md'), 'utf8')).toBe('keep');
  expect(getExitLine(store)).not.toContain('posthog-migrate-email');
});

it('leaves the app untouched if the organization has not approved AI processing', async () => {
  const { store, answer, question, written, done } = start();
  store.setApiUser({
    ...store.session.apiUser,
    organization: { is_ai_data_processing_approved: false },
  } as ApiUser);
  await answer('move');
  expect((await question()).prompt).toContain('stopped');
  await answer('finish');
  await done;
  expect(written()).toEqual([]);
});

it.each(['absent', 'empty', 'unchanged'])(
  'does not promise a report that is %s',
  async (state) => {
    runAgent.mockResolvedValueOnce({
      outcome: RunOutcome.Success,
      snapshot,
    });
    const { answer, question, done, app, store } = start();
    if (state !== 'absent')
      writeFileSync(
        join(app, 'posthog-migrate-email-resend-report.md'),
        state === 'empty' ? '' : 'old',
      );
    await answer('move');
    expect((await question()).prompt).toContain('no new report');
    await answer('finish');
    await done;
    expect(getExitLine(store)).not.toContain('posthog-migrate-email');
  },
);

it('uses the Amazon SES skill’s report filename', async () => {
  const { answer, question, done, written } = start(
    undefined,
    true,
    202,
    '',
    'AwsSes',
  );
  await answer('move');
  expect((await question()).prompt).toContain(
    'posthog-migrate-email-amazon-ses-report.md',
  );
  await answer('finish');
  await done;
  expect(written()).toContain('posthog-migrate-email-amazon-ses-report.md');
});

it('explains a failed skill download without printing the raw error', async () => {
  runAgent.mockResolvedValueOnce({
    outcome: RunOutcome.Failed,
    snapshot,
    failure: {
      code: ErrorCodes.SkillDownloadFailed,
      message: 'private diagnostic',
    },
  });
  const { answer, question, done, written } = start();
  await answer('move');
  const notice = await question();
  expect(notice.prompt).toContain('download');
  expect(notice.prompt).not.toContain('private diagnostic');
  await answer('finish');
  await done;
  expect(written()).toEqual([]);
});

it('reports a crash by code without exposing the original exception', async () => {
  const capture = vi.spyOn(analytics, 'captureException');
  const events = vi.spyOn(analytics, 'wizardCapture');
  runAgent.mockRejectedValueOnce(new Error('private diagnostic'));
  const { answer, question, done, written } = start();
  await answer('move');
  const { prompt } = await question();
  expect(prompt).toContain(ErrorCodes.InternalUnhandled);
  expect(prompt).not.toContain('private diagnostic');
  expect(capture.mock.lastCall?.[0].message).not.toContain(
    'private diagnostic',
  );
  expect(events).toHaveBeenCalledWith('email migration finished', {
    provider: 'Resend',
    source: 'direct',
    success: false,
    error_code: ErrorCodes.InternalUnhandled,
  });
  await answer('finish');
  await done;
  expect(written()).toEqual([]);
});

it.each([
  [422, 'recipient_suppressed', 'suppressed'],
  [422, 'recipient_unreachable', 'unreachable'],
  [422, 'sending_paused', 'paused'],
  [422, 'sending_suspended', 'suspended'],
  [422, 'sandbox_recipient_not_member', 'member'],
  [403, 'sandbox_sender_unavailable', 'sender'],
  [422, 'unrecognized', 'transactional email settings'],
] as const)('explains %i %s without retrying', async (status, code, advice) => {
  const { answer, question, done, sent } = start(undefined, true, status, code);
  await answer('test');
  await answer('ready');
  await answer('phs_fixture');
  await answer('send');
  expect((await question()).prompt).toContain(advice);
  await answer('finish');
  await done;
  expect(sent).toHaveLength(1);
});

it('keeps the key out of a cancelled request and does not migrate', async () => {
  const { sent, done, answer, question, store, written } = start();
  await answer('test');
  await answer('ready');
  await answer('phs_fixture');
  expect((await question()).options?.[0].value).toBe('skip');
  store.cancelPendingQuestion();
  await done;
  expect(sent).toEqual([]);
  expect(written()).toEqual([]);
  expect(store.emailProviderOfferDone).toBe(true);
});

it('requires a verified address before asking for a secret', async () => {
  const { sent, done, answer, question } = start('test@example.org', false);
  await answer('test');
  expect((await question()).prompt).toContain('Verify');
  await answer('finish');
  await done;
  expect(sent).toEqual([]);
});

it.each([403, 422, 503])(
  'does not offer migration or retry a %i response',
  async (status) => {
    const { sent, done, answer, question, written } = start(
      'test@example.org',
      true,
      status,
    );
    await answer('test');
    await answer('ready');
    await answer('phs_fixture');
    await answer('send');
    const q = await question();
    expect(q.prompt).toContain(status === 503 ? 'may have succeeded' : 'Check');
    expect(q.options?.map((o) => o.value)).toEqual(['finish']);
    await answer('finish');
    await done;
    expect(sent).toHaveLength(1);
    expect(written()).toEqual([]);
  },
);

it.each([
  ['test@Outlook.com', 'https://outlook.live.com/mail/inbox'],
  ['test@me.com', 'https://www.icloud.com/mail/'],
  ['test@proton.me', 'https://mail.proton.me/'],
  [
    'dev@acme.example',
    'https://mail.google.com/mail/u/?authuser=dev%40acme.example#search/',
  ],
  ['dev@contoso.example', 'https://outlook.office.com/mail/'],
  ['test@gmail.com.example.org', null],
  ['dev@self-hosted.example', null],
  ['dev@unresolvable.example', null],
])('offers only a known inbox for %s', async (address, url) => {
  mx.set('acme.example', ['alt1.aspmx.l.google.com.', 'aspmx.l.google.com']);
  mx.set('contoso.example', ['contoso-example.mail.protection.outlook.com']);
  mx.set('gmail.com.example.org', ['mx.gmail.com.example.org']);
  mx.set('self-hosted.example', ['mail.notgoogle.com']);
  const { done, answer, question, written } = start(address);
  await answer('test');
  await answer('ready');
  await answer('phs_fixture');
  await answer('send');
  const receipt = await question();
  expect(receipt.prompt).toContain('Your PostHog test email');
  if (url) expect(receipt.prompt).toContain(url);
  else expect(receipt.prompt).not.toContain('https:');
  await answer('finish');
  await done;
  expect(written()).toEqual([]);
});
