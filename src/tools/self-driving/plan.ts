import type {
  QuickSetupApplyBody,
  QuickSetupPlan,
  QuickSetupSuggestion,
} from './types';

/** What the setup screen shows for a plan and the answers given so far. */
export type SetupStep =
  | 'already-set-up'
  | 'unavailable'
  | 'ai-consent'
  | 'github'
  | 'github-no-repository'
  | 'automatic-prs'
  | 'suggestions'
  | 'apply';

export type SetupAnswers = {
  /** The GitHub App is installed, as the integrations poll last saw it. */
  githubAppInstalled: boolean;
  automaticImplementation: boolean | null;
  suggestionIds: string[] | null;
};

export const NO_ANSWERS: SetupAnswers = {
  githubAppInstalled: false,
  automaticImplementation: null,
  suggestionIds: null,
};

/** One name per product: a product can have several source rows with the same label. */
export function sourceLabels(plan: QuickSetupPlan): string[] {
  return [...new Set(plan.sources.map((source) => source.label))];
}

/** The answers that still hold for a plan read again: a suggestion it stopped offering is dropped. */
export function answersForPlan(
  answers: SetupAnswers,
  plan: QuickSetupPlan,
): SetupAnswers {
  if (answers.suggestionIds === null) return answers;
  const offered = new Set(plan.suggestions.map((suggestion) => suggestion.id));
  return {
    ...answers,
    suggestionIds: answers.suggestionIds.filter((id) => offered.has(id)),
  };
}

export function setupStep(
  plan: QuickSetupPlan,
  answers: SetupAnswers,
): SetupStep {
  if (plan.completed) return 'already-set-up';
  // The backend offers no scouts exactly when it would refuse the apply call.
  if (plan.scouts.length === 0) return 'unavailable';
  if (!plan.ai_data_processing_approved) return 'ai-consent';
  // `unknown` means the backend could not check right now; the apply call checks again.
  if (plan.github_repository === 'missing') {
    return answers.githubAppInstalled ? 'github-no-repository' : 'github';
  }
  if (answers.automaticImplementation === null) return 'automatic-prs';
  if (plan.suggestions.length > 0 && answers.suggestionIds === null) {
    return 'suggestions';
  }
  return 'apply';
}

export enum AutomaticPrChoice {
  Off = 'off',
  On = 'on',
}

/** Off comes first, so it is the highlighted default. On is offered only when the login permits it. */
export function automaticPrOptions(permitted: boolean): {
  label: string;
  value: AutomaticPrChoice;
  hint: string;
}[] {
  return [
    {
      label: "No, I'll start PRs myself",
      value: AutomaticPrChoice.Off,
      hint: 'Recommended',
    },
    ...(permitted
      ? [
          {
            label: 'Yes, open draft PRs automatically',
            value: AutomaticPrChoice.On,
            hint: 'Billed to your organization',
          },
        ]
      : []),
  ];
}

export const NO_SUGGESTIONS = 'none';

/** "None" comes first; the rest are the plan's suggestions, in the backend's order. */
export function suggestionOptions(suggestions: QuickSetupSuggestion[]): {
  id: string;
  label: string;
  value: string;
  description?: string;
  exclusive?: boolean;
}[] {
  return [
    {
      id: NO_SUGGESTIONS,
      label: 'None',
      value: NO_SUGGESTIONS,
      exclusive: true,
    },
    ...suggestions.map((suggestion) => ({
      id: suggestion.id,
      label: suggestion.title,
      value: suggestion.id,
      description: suggestion.description,
    })),
  ];
}

/** The picked suggestion ids, without the "None" row. */
export function pickedSuggestionIds(picked: string[]): string[] {
  return picked.filter((id) => id !== NO_SUGGESTIONS);
}

export function buildApplyBody(answers: SetupAnswers): QuickSetupApplyBody {
  const ids = answers.suggestionIds ?? [];
  return {
    automatic_implementation: answers.automaticImplementation === true,
    ...(ids.length > 0 ? { suggestion_ids: ids } : {}),
  };
}

export function inboxUrl(appHost: string, projectId: number): string {
  return `${appHost}/project/${projectId}/inbox`;
}

export function billingUrl(appHost: string): string {
  return `${appHost}/organization/billing`;
}

export function aiConsentUrl(appHost: string, projectId: number): string {
  return `${appHost}/project/${projectId}/settings/organization-details#organization-ai-consent`;
}

/** One line on the first report, or null when there is nothing to say. */
export function firstReportLine(status: string | undefined): string | null {
  switch (status) {
    case 'pending':
    case 'running':
      return 'Your first report is being prepared. It will appear in your inbox when it is ready.';
    case 'report_created':
      return 'Your first report is ready in your inbox.';
    case 'no_data':
    case 'insufficient_data':
      return 'There is not enough data for a first report yet. Reports will appear as data comes in.';
    case 'no_actionable_finding':
      return 'The first check found nothing that needs action yet. Scouts keep watching on their schedule.';
    case 'incomplete':
      return 'The first report did not finish. Scouts keep running on their schedule.';
    default:
      return null;
  }
}
