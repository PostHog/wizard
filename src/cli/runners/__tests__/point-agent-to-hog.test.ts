import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_ENV_KEYS } from '@shared/coding-agent';
import type { ProgramConfig } from '@programs/types';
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
    expect(printed.join('\n').includes('posthog.com/install.sh')).toBe(
      code === 1,
    );
  });

  // hog setup covers some programs; the agent hands the rest to the person.
  it.each([
    ['the default setup', undefined, '  hog setup\n'],
    [
      'a program hog setup covers',
      { command: 'error-tracking' },
      'hog setup --products error-tracking',
    ],
    [
      'a program only a person can run',
      { command: 'self-driving' },
      'npx @posthog/wizard@latest self-driving',
    ],
    [
      'a subcommand only a person can run',
      { command: 'spend', parentCommand: 'audit' },
      'npx @posthog/wizard@latest audit spend',
    ],
  ])('tells the agent what to do for %s', async (_, config, instruction) => {
    vi.stubEnv('HOG_AGENT', '1');

    const result = await collectEnd(() =>
      pointAgentToHog(config as ProgramConfig | undefined),
    );

    expect(result).toBe(1);
    expect(printed.join('\n')).toContain(instruction);
    expect(printed.join('\n').includes('install.sh')).toBe(
      !instruction.startsWith('npx'),
    );
  });
});
