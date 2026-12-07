import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { readPromptFrontmatter } from '@agent';
import { PROGRAM_REGISTRY } from '@programs/program-runner/program-registry';
import { Sequence } from '@shared/constants';
import { TRAITS } from '@services/project-discovery';
import { withFragments } from '@programs/shared/prompt-fragments';

const PROGRAMS = path.resolve(__dirname, '..');
// Every program that bundles prompts.
const BUNDLES = PROGRAM_REGISTRY.filter((c) => c.agentPrompts).map(
  (c) => [c.id, c] as const,
);

// The frontmatter keys the parser reads as flags, and a value as it reads one: without a comment or quotes.
const FLAG_LINE = /^\s*(seed|sink|runnerSeeded|optional):(.*)$/gm;
const flagValue = (raw: string): string =>
  raw
    .replace(/\s+#.*$/, '')
    .trim()
    .replace(/^['"]|['"]$/g, '');

function readPrompts(dir: string): Record<string, string> {
  return Object.fromEntries(
    fs
      .readdirSync(dir)
      .filter((file) => file.endsWith('.md'))
      .map((file) => [
        file.replace(/\.md$/, ''),
        withFragments(fs.readFileSync(path.join(dir, file), 'utf8')),
      ]),
  );
}

it('loads the prompts of every program that has an agent folder', () => {
  const withFolder = fs
    .readdirSync(PROGRAMS)
    .filter((program) => fs.existsSync(path.join(PROGRAMS, program, 'agent')));
  expect(BUNDLES.map(([id]) => id).sort()).toEqual(withFolder.sort());
});

// The orchestrator reads a flow's prompts from its program alone, so a run of one that bundles none fails.
it('bundles the prompts of every program that runs the orchestrator', () => {
  const without = PROGRAM_REGISTRY.filter(
    (c) =>
      (c.agentFlow !== undefined ||
        c.binding?.sequence === Sequence.orchestrator) &&
      !c.agentPrompts,
  ).map((c) => c.id);
  expect(without).toEqual([]);
});

// The runner queues a closing task by the type and label in its frontmatter, and only the runner may queue it.
it('opens every closing task with its type, its label and runnerSeeded', () => {
  const closing = PROGRAM_REGISTRY.flatMap((c) => c.closingTasks ?? []);

  const fields = closing.map((text) => readPromptFrontmatter(text).fields);

  expect(closing.length).toBeGreaterThan(0);
  for (const field of fields) {
    expect(field).toMatchObject({
      type: expect.any(String),
      label: expect.any(String),
      runnerSeeded: 'true',
    });
  }
});

describe.each(BUNDLES)('%s agent prompts', (program, config) => {
  const own = readPrompts(path.join(PROGRAMS, program, 'agent'));

  it('imports every prompt in its agent folder', async () => {
    expect(await config.agentPrompts?.()).toEqual(own);
  });

  it('fills in every shared fragment a prompt names', async () => {
    const bundled = Object.entries((await config.agentPrompts?.()) ?? {});

    const unfilled = bundled.filter(([, text]) => /\{\{> \w+\}\}/.test(text));

    expect(unfilled.map(([type]) => type)).toEqual([]);
  });

  // The parser reads a prompt with no frontmatter as a task with no dependencies, and any flag but `true` as false.
  it('opens every prompt with frontmatter whose flags are true or false', () => {
    const problems = Object.entries(own).flatMap(([type, text]) => {
      const block = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)?.[1];
      if (block === undefined) return [`${type}: no frontmatter`];
      return [...block.matchAll(FLAG_LINE)]
        .filter(([, , value]) => !['true', 'false'].includes(flagValue(value)))
        .map(([line]) => `${type}: ${line.trim()}`);
    });
    expect(problems).toEqual([]);
  });

  // A condition on an unregistered trait never holds, so the task would never be skipped.
  it('names a registered trait in every skipWhen condition', () => {
    const problems = Object.entries(own).flatMap(([type, text]) => {
      const raw = /^skipWhen:\s*[[{](.*)[\]}]/m.exec(text)?.[1] ?? '';
      return raw
        .split(',')
        .map((condition) => condition.split(':')[0].trim())
        .filter((trait) => trait !== '' && !(trait in TRAITS))
        .map((trait) => `${type}: ${trait}`);
    });
    expect(problems).toEqual([]);
  });
});
