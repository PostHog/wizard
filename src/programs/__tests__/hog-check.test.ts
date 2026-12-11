import { beforeEach, describe, expect, test, vi } from 'vitest';

import { warnWithoutHog } from '@programs/shared/hog-check';
import { HOG_FOUND_CONTEXT_KEY, hogMachine } from '@shared/hog-install';
import { Integration } from '@shared/constants';
import { analytics } from '@utils/analytics';
import { SYMBOL_UPLOAD_HOG_FRAMEWORKS } from '@programs/error-tracking';
import { VARIANTS_REQUIRING_HOG } from '@programs/error-tracking-upload-source-maps';

vi.mock('@utils/analytics', () => ({
  analytics: { wizardCapture: vi.fn(), captureException: vi.fn() },
}));
const log = { info: vi.fn(), warn: vi.fn() };
const check = vi.spyOn(hogMachine, 'check');

const HOG = {
  path: '/usr/local/bin/hog',
  binFolder: null,
  command: { executable: '/usr/local/bin/hog', prefixArgs: [], env: {} },
};

const session = (frameworkContext: Record<string, unknown> = {}) => ({
  installDir: '/app',
  frameworkContext,
});

describe('warnWithoutHog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('a missing hog is an event and a warning with the install command', () => {
    check.mockReturnValue({ hog: null, plan: null });

    warnWithoutHog(
      session(),
      'error tracking hog missing',
      { integration: 'swift' },
      log,
    );

    expect(analytics.wizardCapture).toHaveBeenCalledExactlyOnceWith(
      'error tracking hog missing',
      { integration: 'swift' },
    );
    expect(analytics.captureException).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('curl -fsSL https://posthog.com/install.sh | sh'),
    );
  });

  test('an installed hog stays silent', () => {
    check.mockReturnValue({ hog: HOG, plan: null });

    warnWithoutHog(
      session(),
      'error tracking hog missing',
      { integration: 'swift' },
      log,
    );

    expect(analytics.wizardCapture).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
  });

  test('looks for hog once a run, and not at all when the install screen found it', () => {
    check.mockReturnValue({ hog: HOG, plan: null });
    const run = session();
    const afterScreen = session({
      [HOG_FOUND_CONTEXT_KEY]: { path: HOG.path, shellCommand: 'hog' },
    });

    warnWithoutHog(run, 'missing', {}, log);
    warnWithoutHog(run, 'missing', {}, log);
    warnWithoutHog(afterScreen, 'missing', {}, log);

    expect(check).toHaveBeenCalledOnce();
    expect(log.warn).not.toHaveBeenCalled();
  });
});

describe('the two programs that check for hog', () => {
  test('error tracking matches the source-maps program set, keyed by Integration', () => {
    // Both programs check for hog on the same platforms. The source-maps
    // program keys them by uploader variant, and only `ios` is spelled
    // differently (`swift` in Integration).
    const expected = [...VARIANTS_REQUIRING_HOG]
      .map((variant) => (variant === 'ios' ? Integration.swift : variant))
      .sort();
    expect([...SYMBOL_UPLOAD_HOG_FRAMEWORKS].sort()).toEqual(expected);
  });
});
