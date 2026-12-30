import type { LLMProvider, ScanMatch } from '@posthog/warlock';
import { recordExternalScan, scanAndTriage } from '../../../yara-hooks';
import { scanVerdict } from '../../../yara-policy';
import { logToFile } from '@utils/debug';

const UNPAIRED_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

const SCAN_REPORT_TOOL_NAMES: Record<string, string> = {
  read: 'Read',
  bash: 'Bash',
};

export function postScanText(
  content: Array<{ type: string; text?: string }> | undefined,
): string {
  return (content ?? [])
    .map((part) => (part && part.type === 'text' ? part.text : ''))
    .join('\n')
    .replace(UNPAIRED_SURROGATE, '');
}

export function scanReportToolName(toolName: string): string {
  return SCAN_REPORT_TOOL_NAMES[toolName] ?? toolName;
}

/** warlock ScanMatch → the report shape `recordExternalScan` expects. */
export function toReportViolation(m: ScanMatch) {
  return {
    rule: m.rule,
    severity: m.metadata.severity ?? 'unknown',
    category: m.metadata.category ?? 'unknown',
    description: m.metadata.description ?? '',
  };
}

export const POST_SCAN_REJECTED_TEXT =
  'Tool result withheld: the security scan rejected it. The run is terminated.';

export type PostScanToolResult = {
  toolName: string;
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
};

export type PostScanResult =
  | Record<string, never>
  | { content: Array<{ type: 'text'; text: string }>; isError: true };

function withholdAndStop(
  session: { abort(): void },
  state: { criticalViolation: boolean },
): PostScanResult {
  state.criticalViolation = true;
  session.abort();
  return {
    content: [{ type: 'text', text: POST_SCAN_REJECTED_TEXT }],
    isError: true,
  };
}

export async function postScanToolResult(
  event: PostScanToolResult,
  session: { abort(): void },
  state: { criticalViolation: boolean },
  llmProvider: LLMProvider | undefined,
): Promise<PostScanResult> {
  if (state.criticalViolation) return withholdAndStop(session, state);
  const text = postScanText(event.content);
  if (!text) return {};
  try {
    // 'input'-context rules (prompt injection in read content), with
    // triage — same policy as the anthropic PostToolUse Read hook.
    const matches = await scanAndTriage(text, 'input', llmProvider);
    const verdict = scanVerdict(matches);
    // Count the scan even when clean, like the anthropic hooks do.
    recordExternalScan(
      'PostToolUse',
      scanReportToolName(event.toolName),
      matches.map(toReportViolation),
      verdict?.action ?? 'warned',
    );
    if (!verdict) return {};
    if (verdict.terminal) {
      logToFile(
        `[pi-security] POST-SCAN VIOLATION ${event.toolName}: ${verdict.match.rule}`,
      );
      return withholdAndStop(session, state);
    }
    logToFile(
      `[pi-security] POST-SCAN WARNING ${event.toolName}: ${
        verdict.match.rule
      } (severity: ${verdict.match.metadata.severity ?? 'unknown'})`,
    );
  } catch (err) {
    // Fail closed: a scanner error on output latches a violation.
    logToFile('[pi-security] post-scan error — failing closed:', err);
    return withholdAndStop(session, state);
  }
  return {};
}
