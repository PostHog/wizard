import { describe, expect, it } from 'vitest';
import { detectCodingAgent } from '@shared/coding-agent';

const reader =
  (env: Record<string, string>) =>
  (key: string): string | undefined =>
    env[key];

describe('detectCodingAgent', () => {
  it.each([
    ['a plain terminal', {}, undefined],
    ["Claude Code's shell", { CLAUDECODE: '1' }, 'claude-code'],
    ['an agent named by AI_AGENT', { AI_AGENT: 'amp', CLAUDECODE: '1' }, 'amp'],
    ["Cursor's own terminal", { CURSOR_TRACE_ID: 'abc' }, undefined],
    ["Replit's own terminal", { REPL_ID: 'abc' }, undefined],
    ['HOG_AGENT=1 in a plain terminal', { HOG_AGENT: '1' }, 'unknown'],
    [
      'HOG_AGENT=0 under an agent',
      { HOG_AGENT: '0', CODEX_CI: '1' },
      undefined,
    ],
  ])('names the agent for %s', (_, env, agent) => {
    expect(detectCodingAgent(reader(env)).agent).toBe(agent);
  });
});
