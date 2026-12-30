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
