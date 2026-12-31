import { Harness, Sequence } from '@shared/constants';
import type { AbortCase } from '@agent/types';
import { createSkillProgram } from '../shared/skill-program';
import type { ProgramConfig } from '@programs/program-contract';
import { firstEligible } from '../shared/project-exclusions';

const SKILL_ID = 'sending-transactional-emails';
const REPORT_FILE = 'posthog-transactional-email-report.md';
const DOCS_URL = 'https://posthog.com/docs/workflows/transactional-emails';

const TRANSACTIONAL_EMAIL_POSTHOG_TOOLS = [
  'integrations-email-create',
  'integrations-email-status-retrieve',
  'integrations-email-verify-create',
  'integrations-list',
  'media-images-list',
  'message-categories-list',
  'workflows-make-email-template-transactional-execute',
  'workflows-make-email-template-transactional-prepare',
  'workflows-reputation-get',
  'workflows-sending-rules-get',
  'workflows-sending-rules-update',
];

const TRANSACTIONAL_EMAIL_ABORT_CASES: AbortCase[] = [
  {
    match: /^transactional email api not enabled$/i,
    message: "Transactional email isn't enabled for this project",
    body:
      'The transactional email API is in beta, and PostHog turns it on per ' +
      'project. Ask PostHog in the app to enable it for your project, then ' +
      'run this command again.',
    docsUrl: DOCS_URL,
  },
  {
    match: /^no server code found$/i,
    message: 'No server code found',
    body:
      'A transactional email is sent from server code, because the send needs ' +
      "a secret key. The setup agent didn't find server code in this project. " +
      'Run this command again from the project that runs your server.',
    docsUrl: DOCS_URL,
  },
];

export const config: ProgramConfig = {
  // A project with an email provider among its tools.
  appliesTo: (traits) => (traits.emailProviders?.length ?? 0) > 0,
  exclusion: () => ({
    reason: 'no-email-provider',
    label: 'no email provider found',
  }),
  defaultProject: firstEligible,
  ...createSkillProgram({
    skillId: SKILL_ID,
    command: 'email',
    id: 'transactional-email',
    posthogTools: TRANSACTIONAL_EMAIL_POSTHOG_TOOLS,
    description: 'Send your first transactional email from code',
    integrationLabel: 'transactional-email',
    customPrompt:
      `Set up transactional email in this project with the \`${SKILL_ID}\` ` +
      'skill: a verified sender, the email, the project secret API key, and ' +
      'the first send. Follow the skill\'s "Inside the PostHog ' +
      `Wizard" section. Write the final report to ./${REPORT_FILE}: the email ` +
      'the app sends, where its content lives and its template key or ID, ' +
      'the files you changed, the ' +
      'environment variables every deployment needs, and what the person ' +
      'still has to do.',
    successMessage: `Transactional email is set up. View the report at ./${REPORT_FILE}`,
    reportFile: REPORT_FILE,
    docsUrl: DOCS_URL,
    spinnerMessage: 'Setting up transactional email...',
    estimatedDurationMinutes: 5,
    abortCases: TRANSACTIONAL_EMAIL_ABORT_CASES,
  }),
  binding: {
    sequence: Sequence.linear,
    harness: Harness.pi,
  },
};
