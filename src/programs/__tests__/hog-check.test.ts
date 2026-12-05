import { beforeEach, describe, expect, test, vi } from 'vitest';

import {
  resetHogCheckForTests,
  warnWithoutHogOnce,
} from '@programs/shared/hog-check';
import { hogIsInstalled } from '@shared/hog-project/hog-install';
import { Integration } from '@shared/constants';
import { analytics } from '@utils/analytics';
import { SYMBOL_UPLOAD_HOG_FRAMEWORKS } from '@programs/error-tracking';
import { VARIANTS_REQUIRING_HOG } from '@programs/error-tracking-upload-source-maps';

vi.mock(import('@shared/hog-project/hog-install'), async (importOriginal) => ({
  ...(await importOriginal()),
  hogIsInstalled: vi.fn(),
}));
vi.mock('@utils/analytics', () => ({
  analytics: { wizardCapture: vi.fn(), captureException: vi.fn() },
}));
const log = { info: vi.fn(), warn: vi.fn() };

describe('warnWithoutHogOnce', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetHogCheckForTests();
  });

  test('a missing hog is an event and one warning with the install command, whichever program calls', () => {
    vi.mocked(hogIsInstalled).mockReturnValue(false);

    warnWithoutHogOnce(
      'error tracking hog missing',
      { integration: 'swift' },
      '/app',
      log,
    );
    warnWithoutHogOnce(
      'source maps hog missing',
      { variant: 'ios' },
      '/app',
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
    vi.mocked(hogIsInstalled).mockReturnValue(true);

    warnWithoutHogOnce(
      'error tracking hog missing',
      { integration: 'swift' },
      '/app',
      log,
    );

    expect(analytics.wizardCapture).not.toHaveBeenCalled();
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
