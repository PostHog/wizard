import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { AUTOMATABLE_VARIANTS } from '@programs/error-tracking-upload-source-maps/detect';

// The run installs `error-tracking-upload-source-maps-<variant>`, so a variant without a published skill fails every run for its stack.
describe('automatable upload variants', () => {
  it('each have a skill in the recorded context-mill menu', () => {
    const menu = JSON.parse(
      fs.readFileSync(
        path.resolve(
          __dirname,
          '../../../../fixtures/context-mill/skill-menu.json',
        ),
        'utf8',
      ),
    ) as { categories: Record<string, { id: string }[]> };
    const published = new Set(
      (menu.categories['error-tracking-upload-source-maps'] ?? []).map(
        (skill) => skill.id,
      ),
    );

    const missing = AUTOMATABLE_VARIANTS.filter(
      (variant) =>
        !published.has(`error-tracking-upload-source-maps-${variant}`),
    );

    expect(missing).toEqual([]);
  });
});
