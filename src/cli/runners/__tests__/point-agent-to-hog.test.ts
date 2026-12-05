import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLauncher } from '@shared/launcher';
import { collectEnd } from '../signals';
import { pointAgentToHog } from '../point-agent-to-hog';

// The tests may themselves run under a coding agent, so every marker starts empty.
const AGENT_ENV = [
  'HOG_AGENT',
  'AI_AGENT',
  'CLAUDECODE',
  'CLAUDE_CODE',
  'CODEX_SANDBOX',
  'CODEX_CI',
  'CODEX_THREAD_ID',
  'CURSOR_AGENT',
  'GEMINI_CLI',
  'CLINE_ACTIVE',
  'OPENCODE',
  'OPENCODE_CLIENT',
  'AUGMENT_AGENT',
  'ANTIGRAVITY_AGENT',
  'COPILOT_MODEL',
  'COPILOT_ALLOW_ALL',
];

let printed: string[];

beforeEach(() => {
  for (const key of AGENT_ENV) vi.stubEnv(key, '');
  printed = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => {
    printed.push(line);
  });
  vi.spyOn(process.stderr, 'write').mockImplementation(((
    chunk: string,
    ...rest: unknown[]
  ) => {
    printed.push(String(chunk));
    const callback = rest.find((arg) => typeof arg === 'function') as
      | (() => void)
      | undefined;
    callback?.();
    return true;
  }) as typeof process.stderr.write);
});

afterEach(() => {
  setLauncher(undefined);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('pointAgentToHog', () => {
  it.each([
    ['an agent forced by HOG_AGENT', { HOG_AGENT: '1' }, undefined, 1],
    // A dev build only stops an agent that HOG_AGENT names.
    ['an agent marker in a dev build', { CLAUDECODE: '1' }, undefined, 0],
    [
      'an agent under a launcher, which already chose the Wizard',
      { HOG_AGENT: '1' },
      { name: 'hog', command: 'hog wizard' },
      0,
    ],
    ['a person', {}, undefined, 0],
  ])('ends %s with %#', async (_, env, launcher, code) => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    setLauncher(launcher);

    let stopped = false;
    const result = await collectEnd(() => {
      stopped = pointAgentToHog();
    });

    expect(result).toBe(code);
    expect(stopped).toBe(code === 1);
    expect(printed.join('\n').includes('npx hog setup')).toBe(code === 1);
  });
});
