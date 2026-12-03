/** A model or effort set in code must be one the wizard accepts, or the run silently falls through to the next source. */
import { describe, it, expect } from 'vitest';
import { isThinkingLevel, isValidModel } from '@agent';
import { PROGRAM_REGISTRY } from '../program-registry';

const FIELD = /^(model|effort)_(?:pi|sdk):[ \t]*(.*)$/gm;

describe('models and efforts set in code', () => {
  it('every binding model is one the wizard accepts', () => {
    const bad = PROGRAM_REGISTRY.filter(
      (c) => c.binding?.model !== undefined && !isValidModel(c.binding.model),
    ).map((c) => `${c.id}: ${String(c.binding?.model)}`);
    expect(bad).toEqual([]);
  });

  it('every task prompt model and effort is one the wizard accepts', async () => {
    const bad: string[] = [];
    let prompts = 0;
    for (const config of PROGRAM_REGISTRY) {
      for (const [type, text] of Object.entries(
        (await config.agentPrompts?.()) ?? {},
      )) {
        prompts += 1;
        const frontmatter = text.split(/^---$/m)[1] ?? '';
        for (const [, kind, raw] of frontmatter.matchAll(FIELD)) {
          const value = raw.trim();
          const ok =
            kind === 'model' ? isValidModel(value) : isThinkingLevel(value);
          if (!ok) bad.push(`${config.id}/${type}: ${kind} "${value}"`);
        }
      }
    }
    expect(prompts).toBeGreaterThan(0);
    expect(bad).toEqual([]);
  });
});
