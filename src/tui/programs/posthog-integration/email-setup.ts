import { randomUUID } from 'node:crypto';
import {
  runProgram,
  RunOutcome,
  SessionStore,
  storeInteraction,
} from '@programs';
import type { ProgramConfig } from '@programs/types';
import type { AskQuestion } from '@agent/types';
import {
  migrateEmail,
  migrationReportBlocked,
  migrationReportPath,
  migrationReportVersion,
  testEmail,
  type EmailProviderOffer,
  type TestEmailOutcome,
} from '@programs/posthog-integration';
import { ERROR_CATALOG, ErrorCodes, classifyRunFailure } from '@shared/errors';
import { logToFile } from '@utils/debug';
import { RunPhase } from '@shared/run-state';
import { analytics } from '@utils/analytics';
import type { WizardStore } from '@tui/store';

type Ask = (question: AskQuestion) => Promise<string | undefined>;

type Guide = {
  store: WizardStore;
  offer: EmailProviderOffer;
  signal: AbortSignal;
  interaction: ReturnType<typeof storeInteraction>;
  ask: Ask;
};

const FINISH = { label: 'Finish', value: 'finish' };

const FAILED_TEST_GUIDANCE: Record<
  Exclude<TestEmailOutcome, 'queued'>,
  string
> = {
  unknown:
    'The request may have succeeded. Check your inbox and email logs before retrying.',
  key: 'Check that you entered a project secret key for this project.',
  permission:
    'Check that the key has Transactional email write access and that a sender is available.',
  sender:
    'Check your sender and confirm you are a verified member of the organization.',
  recipient_suppressed:
    'This address is suppressed. Check the suppression list in Workflows.',
  recipient_unreachable:
    'This address is unreachable. Check your mailbox and email logs.',
  sending_paused:
    'Sending is paused. Check the project’s sending status in Workflows.',
  sending_suspended:
    'Sending is suspended. Contact PostHog support before trying again.',
  rejected: 'Check the project’s transactional email settings and sender.',
  cancelled: 'Test cancelled.',
};

export async function guideEmailSetup(
  store: WizardStore,
  offer: EmailProviderOffer,
  signal: AbortSignal,
): Promise<void> {
  const interaction = storeInteraction(store.sessions);
  const guide = {
    store,
    offer,
    signal,
    interaction,
    ask: asker(interaction, signal),
  };
  try {
    const path = await guide.ask({
      id: 'path',
      kind: 'single',
      prompt: `I found ${offer.providers.join(
        ', ',
      )}. How would you like to get started?`,
      options: [
        { value: 'test', label: 'Send myself a test email (keep my provider)' },
        { value: 'move', label: 'Move my emails to PostHog' },
        { value: 'skip', label: 'Not now' },
      ],
    });
    analytics.wizardCapture('email setup path', { path: path ?? 'skipped' });
    if (path === 'move') await migrate(guide, 'direct');
    if (path === 'test' && (await sendTestEmail(guide)))
      await migrate(guide, 'after_test');
  } finally {
    if (!signal.aborted) store.setEmailProviderOfferDone();
  }
}

function asker(
  interaction: ReturnType<typeof storeInteraction>,
  signal: AbortSignal,
): Ask {
  return async (question) => {
    if (signal.aborted) return;
    const answers = await interaction.ask?.(
      {
        source: 'Transactional email',
        id: randomUUID(),
        questions: [question],
        richLinks: true,
      },
      { signal },
    );
    const value = answers?.[question.id];
    if (signal.aborted || typeof value !== 'string') return;
    if (value === '__cancelled__') return;
    return value;
  };
}

function notice(ask: Ask, prompt: string) {
  return ask({ id: 'done', kind: 'single', prompt, options: [FINISH] });
}

/** Sends one test email after the user confirms; true when they then choose to migrate. */
async function sendTestEmail({ store, offer, signal, ask }: Guide) {
  const message = testEmail(store.session);
  if (message.error) {
    analytics.wizardCapture('email test result', { outcome: 'unavailable' });
    await notice(ask, message.error);
    return false;
  }
  const hasKey =
    (await ask({
      id: 'key-settings',
      kind: 'single',
      prompt: `Create a project secret API key with the “Send transactional email” preset:
${message.settings}`,
      options: [
        { value: 'ready', label: 'I have the key' },
        { value: 'skip', label: 'Cancel' },
      ],
    })) === 'ready';
  const key =
    hasKey &&
    (await ask({
      id: 'key',
      kind: 'text',
      sensitive: true,
      prompt: "Paste the key for this test only. It won't be saved.",
    }));
  const confirmed =
    key &&
    (await ask({
      id: 'confirm',
      kind: 'single',
      prompt: `Send one test to ${message.to}?
Subject: ${message.subject}
PostHog will use this project's default sender or its test sender. Your app stays unchanged.`,
      options: [
        { value: 'skip', label: 'Cancel' },
        { value: 'send', label: 'Send test email' },
      ],
    })) === 'send';
  if (!key || !confirmed) {
    analytics.wizardCapture('email test result', { outcome: 'cancelled' });
    return false;
  }

  store.setCurrentStage('Sending your test email…');
  const outcome = await message.send(key.trim(), signal);
  analytics.wizardCapture('email test result', { outcome });
  if (outcome !== 'queued') {
    await notice(
      ask,
      `Could not confirm the test email. ${FAILED_TEST_GUIDANCE[outcome]}
${offer.workflowsUrl}`,
    );
    return false;
  }

  const mailbox = await message.mailbox;
  const inbox = mailbox ? `Open your inbox: ${mailbox}\n` : '';
  const receipt = await ask({
    id: 'receipt',
    kind: 'single',
    sensitive: true,
    prompt: `Test queued for ${message.to}.
${inbox}Look for “${message.subject}”. Check spam if it hasn’t arrived yet.`,
    options: [
      { value: 'received', label: 'I received it' },
      { value: 'missing', label: 'It hasn’t arrived' },
      FINISH,
    ],
  });
  if (receipt === 'missing')
    await notice(
      ask,
      `Delivery can take a few minutes. Check email logs in Workflows before sending again.
${offer.workflowsUrl}`,
    );
  if (receipt !== 'received') return false;

  analytics.wizardCapture('email test received', {});
  const next = await ask({
    id: 'after-test',
    kind: 'single',
    prompt: `Your test worked. Move your emails from ${offer.providers.join(
      ', ',
    )} to PostHog?`,
    options: [
      { value: 'finish', label: 'Keep my current provider' },
      { value: 'move', label: 'Move my emails to PostHog' },
    ],
  });
  return next === 'move';
}

async function migrate(guide: Guide, source: 'direct' | 'after_test') {
  const { store, offer, signal, ask } = guide;
  const selected =
    offer.providers.length === 1
      ? offer.providers[0]
      : await ask({
          id: 'provider',
          kind: 'single',
          prompt: 'Which provider would you like to move emails from?',
          options: offer.providers.map((value) => ({ label: value, value })),
        });
  const provider = offer.providers.find((value) => value === selected);
  if (!provider || signal.aborted) return;

  const migration = migrateEmail(provider, offer.workflowsUrl);
  const directory = store.session.installDir;
  const checklist = migrationReportPath(directory, migration.reportFile);
  if (migrationReportBlocked(directory, migration.reportFile)) {
    await notice(
      ask,
      `The migration did not start: ${checklist} is not a regular file. Remove it and run the Wizard again.`,
    );
    return;
  }
  analytics.wizardCapture('email migration started', { provider, source });
  store.setCurrentStage(`Preparing to move emails from ${provider}…`);
  const reportVersion = () =>
    migrationReportVersion(directory, migration.reportFile);
  const before = reportVersion();
  const migrated = await runAgent(guide, migration).catch((error: unknown) => {
    const { code } = classifyRunFailure(error);
    const message = `Email migration failed (${code})`;
    logToFile(message);
    analytics.captureException(new Error(message), { error_code: code });
    return { outcome: RunOutcome.Crashed, failure: { code } };
  });
  if (signal.aborted) return;
  const after = reportVersion();
  const finished = migrated.outcome === RunOutcome.Success;
  const success = finished && after !== undefined && after !== before;
  const code = finished
    ? undefined
    : migrated.failure?.code ?? ErrorCodes.InternalUnhandled;
  analytics.wizardCapture('email migration finished', {
    provider,
    source,
    success,
    error_code: code ?? (success ? undefined : 'missing_report'),
  });
  if (success) {
    store.setEmailMigrationReport(checklist);
    await notice(
      ask,
      `The migration agent finished. Review the changes and the checklist in ${checklist} before deploying.`,
    );
    return;
  }
  const reason = code
    ? `${ERROR_CATALOG[code].description} (${code})`
    : 'There is no new report for this run.';
  await notice(
    ask,
    `The migration agent stopped. ${reason}
Check any local changes before continuing in Workflows. Your PostHog installation is complete.
${offer.workflowsUrl}`,
  );
}

async function runAgent(
  { store, signal, interaction }: Guide,
  config: ProgramConfig,
) {
  const session = store.session;
  const child = new SessionStore({
    ...session,
    skillId: config.skillId ?? null,
    runPhase: RunPhase.Idle,
    outroData: null,
  });
  try {
    return await runProgram(
      config.id,
      {
        store: child,
        config,
        project: session.runProject,
        composed: true,
        wizardFlags: { ...analytics.getCachedWizardFlags() },
        wizardFlagPayloads: analytics.getWizardFlagPayloads(),
      },
      {
        signal,
        interaction,
        onProgress: ({ event }) => {
          if (event.kind === 'stage') store.setCurrentStage(event.stage);
          if (event.kind === 'status') store.setCurrentStage(event.message);
        },
      },
    );
  } finally {
    const refreshed = child.session.credentials;
    if (refreshed && refreshed !== session.credentials)
      store.setAccessToken(refreshed);
    analytics.setProgramTags();
  }
}
