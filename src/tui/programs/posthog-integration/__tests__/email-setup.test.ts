import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { HostResolution } from '@shared/host-resolution';
import type { ApiUser } from '@shared/api';
import { WizardStore } from '@tui/store';
import { buildSession, RunOutcome } from '@programs';
import { guideEmailSetup } from '../email-setup';

/**
 * Behaves like the real runner at its contract: the guide passes no login provider, so a child
 * session without the held login fails as `logIn` does, and a run writes its report into the
 * selected app.
 */
vi.mock(import('@programs'), async (original) => ({
  ...(await original()),
  runProgram: (programId, { store, config }, options) => {
    const { credentials, installDir } = store.session;
    const reportFile =
      typeof config?.run === 'object' ? config.run.reportFile : undefined;
    const ended = (outcome: RunOutcome) =>
      Promise.resolve({
        programId,
        outcome,
        runResults: [],
        artifacts: { reportFile },
        diagnostics: [],
      });
    if (!credentials || options?.credentials) return ended(RunOutcome.Failed);
    options?.onProgress?.({
      runId: 'migration',
      event: { kind: 'status', message: 'Moving the welcome email' },
    });
    writeFileSync(
      join(installDir, reportFile ?? 'report.md'),
      `Followed ${config?.skillId ?? 'no skill'} for project ${
        credentials.projectId
      }`,
    );
    return ended(RunOutcome.Success);
  },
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

function start(email = 'test@gmail.com', verified = true, status = 202) {
  const store = new WizardStore();
  const app = mkdtempSync(join(tmpdir(), 'email-setup-'));
  apps.push(app);
  store.launch(buildSession({ installDir: app }));
  store.setApiUser({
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
      Response.json({ message_id: 'test-id', replayed: false }, { status }),
    );
  });
  const controller = new AbortController();
  const done = guideEmailSetup(store, offer, controller.signal);
  const question = async () => {
    await vi.waitFor(() =>
      expect(store.session.pendingQuestion).not.toBeNull(),
    );
    return store.session.pendingQuestion!.questions[0];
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
  return { sent, done, question, answer, store, controller, report, written };
}

const apps: string[] = [];

afterEach(() => {
  for (const app of apps.splice(0)) rmSync(app, { recursive: true });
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
  expect((await question()).prompt).toContain(
    'https://mail.google.com/mail/u/?authuser=test%40gmail.com#search/subject%3A%22Your%20PostHog%20test%20email%22',
  );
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
    const { sent, done, answer, question, store, report } = start();
    if (route === 'after receipt') {
      await answer('test');
      await answer('ready');
      await answer('phs_fixture');
      await answer('send');
      await answer('received');
    }
    await answer('move');
    expect((await question()).prompt).toContain(
      'Review the changes and the checklist in ./posthog-migrate-email-resend-report.md',
    );
    expect(store.currentStage?.stage).toBe('Moving the welcome email');
    await answer('finish');
    await done;
    expect(report()).toBe('Followed migrate-email-resend for project 42');
    expect(sent).toHaveLength(route === 'direct' ? 0 : 1);
  },
);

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
