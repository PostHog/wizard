/**
 * Every task runs `DEFAULT_RUN_MODEL` unless `wizard-model-overrides` moves it.
 * A model or effort set in a prompt or binding is a deliberate exception: it
 * is listed below with its reason, its model is registered, and Pi sends its
 * effort unchanged. Prompts are read the way the runtime reads them.
 */
import { describe, it, expect } from 'vitest';
import {
  isRegisteredModel,
  isSendableEffort,
  readPromptFrontmatter,
} from '@agent';
import { PROGRAM_REGISTRY } from '../program-registry';

/** Deliberate exceptions, keyed `<program>` for a binding or `<program>/<task>` for a prompt, with the reason. */
const EXCEPTIONS: Record<string, string> = {};

const PROMPT_FIELDS = ['model_pi', 'effort_pi', 'model_sdk', 'effort_sdk'];

/** Problems with one coded model and effort, or none. */
function check(
  where: string,
  model: unknown,
  effort: unknown,
  labels = { model: 'model', effort: 'effort' },
): string[] {
  if (model === undefined && effort === undefined) return [];
  const bad: string[] = [];
  if (!(where in EXCEPTIONS)) bad.push(`${where}: not a listed exception`);
  if (model !== undefined && !isRegisteredModel(model))
    bad.push(`${where}: ${labels.model} "${String(model)}" is not registered`);
  if (effort !== undefined && !isSendableEffort(effort))
    bad.push(
      `${where}: ${labels.effort} "${String(
        effort,
      )}" is not an effort Pi sends`,
    );
  return bad;
}

describe('models and efforts set in code', () => {
  it('a binding sets them only as a listed, valid exception', () => {
    const bad = PROGRAM_REGISTRY.flatMap((config) => [
      ...check(config.id, config.binding?.model, config.binding?.thinkingLevel),
      ...Object.entries(config.binding?.contextMillOverride ?? {}).flatMap(
        ([role, pick]) =>
          check(`${config.id}/${role}`, pick.model, pick.thinkingLevel),
      ),
    ]);
    expect(bad).toEqual([]);
  });

  it('a task prompt sets them only as a listed, valid exception', async () => {
    const bad: string[] = [];
    let prompts = 0;
    for (const config of PROGRAM_REGISTRY) {
      for (const [type, text] of Object.entries(
        (await config.agentPrompts?.()) ?? {},
      )) {
        prompts += 1;
        const { fields } = readPromptFrontmatter(text);
        const where = `${config.id}/${type}`;
        for (const harness of ['pi', 'sdk']) {
          bad.push(
            ...check(
              where,
              fields[`model_${harness}`],
              fields[`effort_${harness}`],
              {
                model: `model_${harness}`,
                effort: `effort_${harness}`,
              },
            ),
          );
        }
      }
    }
    expect(prompts).toBeGreaterThan(0);
    expect(bad).toEqual([]);
  });

  it('reads a prompt the way the runtime does', () => {
    const { fields } = readPromptFrontmatter(
      '---\n  effort_pi: medium # a note\nmodel_pi: "openai/gpt-6.1-terra"\n---\nbody',
    );
    expect(
      Object.fromEntries(PROMPT_FIELDS.map((k) => [k, fields[k]])),
    ).toEqual({
      model_pi: 'openai/gpt-6.1-terra',
      effort_pi: 'medium',
      model_sdk: undefined,
      effort_sdk: undefined,
    });
  });
});
