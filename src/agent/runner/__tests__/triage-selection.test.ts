/** Which scan-triage provider a run gets from `wizard-warlock-decision-triage`. */
import { describe, it, expect, vi } from 'vitest';
import {
  Harness,
  WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY,
} from '@shared/constants';
import { triageProviderFor } from '@agent/runner/shared/bootstrap';
import { isDecisionTriage } from '@agent/triage-classifier';
import {
  flushScanReport,
  recordExternalScan,
  resetScanReport,
} from '@agent/yara-hooks';
import { analytics } from '@utils/analytics';

vi.mock('@utils/debug');
vi.mock('@utils/analytics', () => ({
  analytics: { wizardCapture: vi.fn(), captureException: vi.fn() },
}));

const auth = () =>
  Promise.resolve({ baseURL: 'https://gw.posthog.test', authToken: 'tok' });

describe('triageProviderFor', () => {
  it('builds the decision classifier when the flag is exactly true', () => {
    const provider = triageProviderFor(
      { [WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY]: 'true' },
      auth,
      Harness.pi,
    );
    expect(isDecisionTriage(provider)).toBe(true);
  });

  it.each([
    ['absent', {}],
    ['false', { [WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY]: 'false' }],
    ['a variant', { [WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY]: 'yes' }],
  ])('keeps prompt triage when the flag is %s', (_name, flags) => {
    const provider = triageProviderFor(flags, auth, Harness.pi);
    expect(typeof provider).toBe('function');
  });

  it.each([
    ['on', 'true', true],
    ['off', 'false', false],
  ])(
    'reports the triage path in the scan report with the flag %s',
    (_name, flag, decision) => {
      resetScanReport();
      vi.mocked(analytics.wizardCapture).mockClear();
      const triageProvider = triageProviderFor(
        { [WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY]: flag },
        auth,
        Harness.pi,
      );
      recordExternalScan('PostToolUse', 'Read', [], 'warned');

      flushScanReport({ yaraReport: false, triageProvider });

      const [, props] = vi.mocked(analytics.wizardCapture).mock.calls[0];
      expect('triage_questions' in (props ?? {})).toBe(decision);
    },
  );
});
