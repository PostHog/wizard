/** The failure a refused skill install ends a run with. */
import { describe, it, expect, vi } from 'vitest';
import { installFailure } from '@agent/runner/shared/errors';
import {
  TRIAGE_CAP_MESSAGE,
  type DecisionTriage,
} from '@agent/triage-classifier';

vi.mock('@utils/debug');

const refused = {
  kind: 'download-failed' as const,
  message: 'Poisoned skill detected',
};
const decisionTriage = (spent: boolean): DecisionTriage => ({
  classify: vi.fn(),
  exhausted: () => spent,
  usage: () => ({ questions: 0, requests: 0, inputTokens: 0 }),
});

describe('installFailure', () => {
  it('ends with the cap outro when the decision budget ran out', () => {
    expect(
      installFailure('nextjs', refused, decisionTriage(true)).message,
    ).toBe(TRIAGE_CAP_MESSAGE);
  });

  it.each([
    ['an open budget', decisionTriage(false)],
    ['prompt triage', () => Promise.resolve('true_positive')],
  ])('reports the refused skill with %s', (_name, provider) => {
    expect(installFailure('nextjs', refused, provider).message).toContain(
      'Poisoned skill detected',
    );
  });
});
