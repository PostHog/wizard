import { redactSecrets } from '@shared/mcp-clients/results';

export function loggedToolArgs(toolName: string, args: unknown): string {
  if (toolName === 'set_env_values' && args && typeof args === 'object') {
    const { filePath, values } = args as {
      filePath?: unknown;
      values?: unknown;
    };
    const keys =
      values && typeof values === 'object' ? Object.keys(values) : [];
    return JSON.stringify({ filePath, keys }).slice(0, 200);
  }
  return redactSecrets(JSON.stringify(args ?? {}).slice(0, 2000)).slice(0, 200);
}
