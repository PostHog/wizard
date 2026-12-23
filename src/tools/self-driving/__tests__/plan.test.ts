import {
  AutomaticPrChoice,
  NO_ANSWERS,
  NO_SUGGESTIONS,
  automaticPrOptions,
  buildApplyBody,
  pickedSuggestionIds,
  setupStep,
  suggestionOptions,
  type SetupAnswers,
} from '../plan';
import type { QuickSetupPlan } from '../types';

const plan = (overrides: Partial<QuickSetupPlan> = {}): QuickSetupPlan => ({
  completed: false,
  github_repository: 'connected',
  ai_data_processing_approved: true,
  billing_pause_detail: null,
  sources: [],
  scouts: [{ skill_name: 'signals-scout-general', display_name: 'General' }],
  suggestions: [],
  automatic_implementation_default: false,
  ...overrides,
});

const suggestion = {
  id: 's-1',
  kind: 'canonical',
  skill_name: 'signals-scout-apm',
  title: 'Watch slow endpoints',
  description: 'Flags endpoints whose latency climbs.',
};

const answers = (overrides: Partial<SetupAnswers> = {}): SetupAnswers => ({
  ...NO_ANSWERS,
  ...overrides,
});

describe('setupStep', () => {
  it.each<[string, Partial<QuickSetupPlan>, Partial<SetupAnswers>, string]>([
    [
      'a completed setup ends before any check',
      { completed: true, ai_data_processing_approved: false },
      {},
      'already-set-up',
    ],
    [
      'a project quick setup cannot serve stops before any question',
      { scouts: [], ai_data_processing_approved: false },
      {},
      'unavailable',
    ],
    [
      'AI consent comes before GitHub',
      { ai_data_processing_approved: false, github_repository: 'missing' },
      {},
      'ai-consent',
    ],
    [
      'a missing repository asks for GitHub',
      { github_repository: 'missing' },
      {},
      'github',
    ],
    [
      'an installed app that still sees no repository says so',
      { github_repository: 'missing' },
      { githubAppInstalled: true },
      'github-no-repository',
    ],
    [
      'an unknown repository state goes on to the questions',
      { github_repository: 'unknown' },
      {},
      'automatic-prs',
    ],
    ['the PR question comes next', {}, {}, 'automatic-prs'],
    [
      'no suggestions skips their question',
      {},
      { automaticImplementation: false },
      'apply',
    ],
    [
      'fresh suggestions ask once',
      { suggestions: [suggestion] },
      { automaticImplementation: true },
      'suggestions',
    ],
    [
      'answered suggestions apply',
      { suggestions: [suggestion] },
      { automaticImplementation: true, suggestionIds: [] },
      'apply',
    ],
  ])('%s', (_name, planOverrides, answerOverrides, expected) => {
    expect(setupStep(plan(planOverrides), answers(answerOverrides))).toBe(
      expected,
    );
  });
});

describe('question options', () => {
  it('puts declining automatic PRs first', () => {
    expect(automaticPrOptions(true).map((option) => option.value)).toEqual([
      AutomaticPrChoice.Off,
      AutomaticPrChoice.On,
    ]);
  });

  it('puts None first and labels suggestions by title', () => {
    const options = suggestionOptions([suggestion]);
    expect(options[0]).toMatchObject({
      value: NO_SUGGESTIONS,
      exclusive: true,
    });
    expect(options[1]).toEqual({
      id: suggestion.id,
      label: suggestion.title,
      value: suggestion.id,
      description: suggestion.description,
    });
  });

  it('drops None from the picked ids', () => {
    expect(pickedSuggestionIds([NO_SUGGESTIONS])).toEqual([]);
    expect(pickedSuggestionIds(['s-1', 's-2'])).toEqual(['s-1', 's-2']);
  });
});

describe('buildApplyBody', () => {
  it('sends automatic PRs off and no suggestion ids by default', () => {
    expect(buildApplyBody(NO_ANSWERS)).toEqual({
      automatic_implementation: false,
    });
  });

  it('sends the choice and the picked suggestions', () => {
    expect(
      buildApplyBody(
        answers({ automaticImplementation: true, suggestionIds: ['s-1'] }),
      ),
    ).toEqual({ automatic_implementation: true, suggestion_ids: ['s-1'] });
  });

  it('leaves suggestion ids out when none were picked', () => {
    expect(
      buildApplyBody(
        answers({ automaticImplementation: false, suggestionIds: [] }),
      ),
    ).toEqual({ automatic_implementation: false });
  });
});
