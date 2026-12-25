import type { Credentials } from '@shared/api';
import { wizardCommand } from '@shared/launcher';
import { OutroKind, type OutroData } from '@shared/outro';
import { PRICING_NOTE } from './copy';
import {
  billingUrl,
  firstReportLine,
  inboxUrl,
  sourceLabels,
  type SetupAnswers,
} from './plan';
import type { QuickSetupPlan, QuickSetupState } from './types';

const rerun = (): string => `${wizardCommand()} self-driving`;

const inboxLink = (credentials: Credentials) => ({
  label: 'Your Self-driving inbox',
  url: inboxUrl(credentials.host.appHost, credentials.projectId),
});

export function alreadySetUpOutro(credentials: Credentials): OutroData {
  return {
    kind: OutroKind.Success,
    message: 'Self-driving is already set up for this project.',
    agentless: true,
    primaryLink: inboxLink(credentials),
  };
}

export function wrongProjectOutro(): OutroData {
  return {
    kind: OutroKind.Cancel,
    message: 'Setup stopped before any change',
    body: `Run ${rerun()} again and choose the project this repo uses when you sign in.`,
  };
}

export function aiConsentOutro(): OutroData {
  return {
    kind: OutroKind.Cancel,
    message: 'AI data processing approval required',
    body:
      'An organization admin needs to approve AI data processing before Self-driving can run. ' +
      `Once it is on, run ${rerun()} again. Nothing was changed.`,
  };
}

export function noRepositoryOutro(): OutroData {
  return {
    kind: OutroKind.Cancel,
    message: 'GitHub repository access required',
    body:
      'The PostHog GitHub App is installed but can see no repository. ' +
      `Grant it access to a repository, then run ${rerun()} again. Nothing was changed.`,
  };
}

export function missingScopesOutro(missing: readonly string[]): OutroData {
  return {
    kind: OutroKind.Error,
    message: 'Setup needs permissions that were not granted',
    body: [
      'Missing permissions:',
      ...missing.map((scope) => `  • ${scope}`),
      '',
      `Nothing was changed. Run ${rerun()} again and approve all permissions on the PostHog authorization screen.`,
      'If that screen does not reappear, revoke the existing PostHog Wizard authorization in your PostHog settings first.',
    ].join('\n'),
  };
}

export function setupErrorOutro(message: string): OutroData {
  return {
    kind: OutroKind.Error,
    message: 'Self-driving setup did not finish',
    body: message,
  };
}

export function appliedOutro(
  credentials: Credentials,
  plan: QuickSetupPlan,
  answers: SetupAnswers,
  state: QuickSetupState,
): OutroData {
  const pickedIds = answers.suggestionIds ?? [];
  const picked = plan.suggestions.filter((suggestion) =>
    pickedIds.includes(suggestion.id),
  );
  const changes = [
    plan.sources.length > 0
      ? `Signal sources on: ${sourceLabels(plan).join(', ')}`
      : null,
    plan.scouts.length > 0
      ? `Scouts on: ${plan.scouts.map((s) => s.display_name).join(', ')}`
      : null,
    picked.length > 0
      ? `Suggested scouts added: ${picked.map((s) => s.title).join(', ')}`
      : null,
    `Automatic draft PRs: ${answers.automaticImplementation ? 'on' : 'off'}`,
  ].filter((line): line is string => line !== null);
  const body = [
    // The backend skips the first report while billing is paused, though it still answers "pending".
    plan.billing_pause_detail
      ? 'No first report was started, because Self-driving is paused.'
      : firstReportLine(state.first_report?.status),
    plan.billing_pause_detail
      ? `${plan.billing_pause_detail} Billing: ${billingUrl(
          credentials.host.appHost,
        )}`
      : null,
    PRICING_NOTE,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
  return {
    kind: OutroKind.Success,
    message: 'Self-driving is on.',
    agentless: true,
    primaryLink: inboxLink(credentials),
    changes,
    body,
    nextSteps: {
      heading: 'In your inbox you can:',
      items: [
        'Investigate reports with the agent',
        'Tag teammates to loop them in',
        answers.automaticImplementation
          ? 'Review the draft PRs Self-driving opens'
          : 'Start a PR when you like the proposed fix',
      ],
    },
  };
}
