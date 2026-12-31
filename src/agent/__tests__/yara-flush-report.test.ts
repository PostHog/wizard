import { WIZARD_YARA_REPORT_FILE } from '@utils/paths';
import { writeFileAtomic } from '@utils/atomic-write';

vi.mock('@utils/debug');
vi.mock('@utils/analytics', () => ({
  analytics: { wizardCapture: vi.fn(), captureException: vi.fn() },
}));
vi.mock('@utils/atomic-write');

import {
  flushScanReport,
  recordExternalScan,
  resetScanReport,
} from '@agent/yara-hooks';

describe('flushScanReport', () => {
  beforeEach(() => {
    resetScanReport();
    vi.mocked(writeFileAtomic).mockClear();
  });

  it('returns the report line once when a report was requested', () => {
    recordExternalScan('PostToolUse', 'Write', [], 'warned');

    const line = flushScanReport({ yaraReport: true });

    expect(line).toContain(`YARA scan report: ${WIZARD_YARA_REPORT_FILE}`);
    expect(line).toContain('1 tool calls scanned, 0 violations detected');
    expect(writeFileAtomic).toHaveBeenCalledWith(
      WIZARD_YARA_REPORT_FILE,
      expect.stringContaining('"totalScans": 1'),
      { mode: 0o600 },
    );
    // Idempotent: the first flush zeroed the scan state.
    expect(flushScanReport({ yaraReport: true })).toBeUndefined();
  });

  it('returns nothing without --yara-report, but still flushes the state', () => {
    recordExternalScan('PostToolUse', 'Write', [], 'warned');

    expect(flushScanReport({ yaraReport: false })).toBeUndefined();
    expect(writeFileAtomic).not.toHaveBeenCalled();
    expect(flushScanReport({ yaraReport: true })).toBeUndefined();
  });
});
