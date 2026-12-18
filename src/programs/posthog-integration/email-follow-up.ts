import { randomUUID } from 'node:crypto';
import { resolveMx } from 'node:dns/promises';
import { z } from 'zod';
import type { EmailProviderKind } from '@services/project-discovery';
import { Harness, Sequence } from '@shared/constants';
import { VERSION } from '@shared/version';
import type { ProgramConfig, ProgramSession } from '@programs/program-contract';

const MIGRATION_SKILLS: Partial<Record<EmailProviderKind, string>> = {
  AwsSes: 'migrate-email-amazon-ses',
  Brevo: 'migrate-email-brevo',
  Loops: 'migrate-email-loops',
  Mailjet: 'migrate-email-mailjet',
  Resend: 'migrate-email-resend',
  SendGrid: 'migrate-email-sendgrid',
  SparkPost: 'migrate-email-sparkpost',
};

export function migrateEmail(
  provider: EmailProviderKind,
): ProgramConfig & { reportFile: string } {
  const migrationSkill = MIGRATION_SKILLS[provider];
  const skillId = migrationSkill ?? 'sending-transactional-emails';
  const slug = provider.toLowerCase();
  const reportFile = `posthog-migrate-email-${slug}-report.md`;
  return {
    id: 'transactional-email',
    description: 'Move existing transactional emails to PostHog',
    skillId,
    reportFile,
    binding: { sequence: Sequence.linear, harness: Harness.pi },
    run: {
      integrationLabel: 'email-migration',
      skillId,
      reportFile,
      analyticsTags: { migrated_from: slug },
      customPrompt: () =>
        `Help the user move existing transactional emails from ${provider} to PostHog. ` +
        (migrationSkill
          ? `Follow the ${skillId} workflow. `
          : 'Follow references/moving-from-other-providers.md in the sending-transactional-emails skill, one low-risk email at a time. ') +
        'Use wizard_ask to agree on the sends before editing. Leave unsupported sends on the existing provider. ' +
        'Never send email, change live traffic, remove credentials or deploy. Ask the user to handle DNS and account changes. ' +
        'Use sensitive wizard_ask and set_env_values for any new key. ' +
        `Write the migration plan, changes, checks and remaining steps to ${reportFile}.`,
      spinnerMessage: 'Preparing your email migration...',
      successMessage: 'Review the migration report before deploying.',
      estimatedDurationMinutes: 5,
      docsUrl: 'https://posthog.com/docs/workflows/transactional-emails',
    },
  };
}

const TEST_SUBJECT = 'Your PostHog test email';
const CLOUD_HOSTS = ['https://us.posthog.com', 'https://eu.posthog.com'];

type Inbox = (to: string) => string;

/** Opens the signed-in Gmail account on a search for the test email. */
const gmail: Inbox = (to) =>
  `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(
    to,
  )}#search/subject%3A%22${encodeURIComponent(TEST_SUBJECT)}%22`;
const page =
  (url: string): Inbox =>
  () =>
    url;

const INBOXES = new Map<string, Inbox>(
  Object.entries({
    'gmail.com': gmail,
    'googlemail.com': gmail,
    'outlook.com': page('https://outlook.live.com/mail/inbox'),
    'hotmail.com': page('https://outlook.live.com/mail/inbox'),
    'live.com': page('https://outlook.live.com/mail/inbox'),
    'msn.com': page('https://outlook.live.com/mail/inbox'),
    'yahoo.com': page('https://mail.yahoo.com/'),
    'ymail.com': page('https://mail.yahoo.com/'),
    'icloud.com': page('https://www.icloud.com/mail/'),
    'me.com': page('https://www.icloud.com/mail/'),
    'mac.com': page('https://www.icloud.com/mail/'),
    'proton.me': page('https://mail.proton.me/'),
    'protonmail.com': page('https://mail.proton.me/'),
    'pm.me': page('https://mail.proton.me/'),
    'fastmail.com': page('https://app.fastmail.com/'),
  }),
);

/** Work addresses: the mail host behind the domain's MX records. */
const MAIL_HOSTS: [RegExp, Inbox][] = [
  [/(^|\.)google(mail)?\.com$/, gmail],
  [
    /\.mail\.protection\.outlook\.com$/,
    page('https://outlook.office.com/mail/'),
  ],
];

async function findInbox(to: string): Promise<string | undefined> {
  const domain = to.split('@')[1].toLowerCase();
  const known = INBOXES.get(domain);
  if (known) return known(to);
  const records = await Promise.race([
    resolveMx(domain),
    new Promise<never>((_, reject) => setTimeout(reject, 2000).unref()),
  ]).catch(() => []);
  for (const { exchange } of records) {
    const host = exchange.toLowerCase().replace(/\.$/, '');
    const inbox = MAIL_HOSTS.find(([pattern]) => pattern.test(host));
    if (inbox) return inbox[1](to);
  }
}

export type TestEmailOutcome =
  | 'queued'
  | 'key'
  | 'permission'
  | 'sender'
  | 'rejected'
  | 'unknown'
  | 'cancelled';

export function testEmail({ credentials, apiUser }: ProgramSession) {
  const to = apiUser?.email;
  if (
    !apiUser?.is_email_verified ||
    !to ||
    !z.string().email().safeParse(to).success
  )
    return {
      error:
        'Verify your PostHog email address and sign in again before sending a test.',
    } as const;
  const host = credentials?.host.appHost;
  if (!credentials || !host || !CLOUD_HOSTS.includes(host))
    return {
      error: 'The Wizard can send a test only on PostHog Cloud.',
    } as const;
  const project = credentials.projectId;
  const idempotencyKey = randomUUID();
  return {
    to,
    subject: TEST_SUBJECT,
    /** Starts now, so the lookup runs while the person creates the key. */
    mailbox: findInbox(to),
    settings: `${host}/project/${project}/settings/environment-secret-api-keys`,
    async send(key: string, signal: AbortSignal): Promise<TestEmailOutcome> {
      if (signal.aborted) return 'cancelled';
      if (!/^phs_[a-zA-Z0-9_-]+$/.test(key)) return 'key';
      try {
        const response = await fetch(
          `${host}/api/projects/${project}/messaging/send/email/`,
          {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
            headers: {
              Authorization: `Bearer ${key}`,
              'Content-Type': 'application/json',
              'Idempotency-Key': idempotencyKey,
              'X-PostHog-Integration': `posthog-wizard/${VERSION}`,
            },
            body: JSON.stringify({
              to,
              template_key: 'posthog-wizard-test',
              subject: TEST_SUBJECT,
              text: 'Your test email arrived! Return to the PostHog Wizard to continue. Your existing email provider is unchanged.',
            }),
          },
        );
        if (response.status === 202) {
          const queued = z
            .object({ message_id: z.string().min(1) })
            .safeParse(await response.json());
          return queued.success ? 'queued' : 'unknown';
        }
        if (response.status === 401) return 'key';
        if (response.status === 403) return 'permission';
        if (response.status === 422) return 'sender';
        return response.status >= 500 ? 'unknown' : 'rejected';
      } catch {
        return 'unknown';
      }
    },
  };
}
