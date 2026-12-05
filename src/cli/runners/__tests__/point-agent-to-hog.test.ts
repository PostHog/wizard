import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_ENV_KEYS } from '@shared/coding-agent';
import { setLauncher } from '@shared/launcher';
import { drainedWrite } from '../../__tests__/helpers/drained-write.no-jest';
import { collectEnd } from '../signals';
import { pointAgentToHog } from '../point-agent-to-hog';

let printed: string[];

beforeEach(() => {
  // The tests may themselves run under a coding agent, so every marker starts empty.
  for (const key of AGENT_ENV_KEYS) vi.stubEnv(key, '');
  printed = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => {
    printed.push(line);
  });
  vi.spyOn(process.stderr, 'write').mockImplementation(drainedWrite(printed));
});

afterEach(() => {
  setLauncher(undefined);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('pointAgentToHog', () => {
  it.each([
    ['an agent forced by HOG_AGENT', { HOG_AGENT: '1' }, undefined, 1],
    // Outside a published build, only an agent that HOG_AGENT names is stopped.
    [
      'an agent marker outside a published build',
      { CLAUDECODE: '1' },
      undefined,
      0,
    ],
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

    let reachedNext = false;
    const result = await collectEnd(() => {
      pointAgentToHog();
      reachedNext = true;
    });

    expect(result).toBe(code);
    expect(reachedNext).toBe(code === 0);
    expect(printed.join('\n').includes('npx hog setup')).toBe(code === 1);
  });
});
