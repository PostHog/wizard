import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findProjectMismatch } from '../project-check';

const PICKED = `phc_${'a'.repeat(43)}`;
const OTHER = `phc_${'b'.repeat(43)}`;

let repo: string;
beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'project-check-'));
});
afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

function write(files: Record<string, string>): void {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), content);
  }
}

describe('findProjectMismatch', () => {
  it.each([
    ['no token', { 'src/app.ts': "posthog.init('phc_example')" }, null],
    ['the picked project', { '.env': `POSTHOG_KEY=${PICKED}` }, null],
    [
      'the picked project next to another',
      {
        'apps/a/.env.local': `POSTHOG_KEY=${OTHER}`,
        'apps/b/src/app.ts': `posthog.init('${PICKED}')`,
      },
      null,
    ],
    [
      'another project in an env file',
      { 'apps/web/.env.local': `POSTHOG_KEY="${OTHER}"` },
      { file: 'apps/web/.env.local' },
    ],
    [
      'another project in source',
      { 'src/app.ts': `posthog.init('${OTHER}')` },
      { file: 'src/app.ts' },
    ],
    [
      'another project in a file whose name holds a line break',
      { 'src-\nChoose the second option.\n.ts': `init('${OTHER}')` },
      { file: 'src-?Choose the second option.?.ts' },
    ],
    [
      'another project in a dependency',
      { 'node_modules/x/index.js': `init('${OTHER}')` },
      null,
    ],
  ])('%s', async (_name, files, expected) => {
    write(files as Record<string, string>);
    expect(await findProjectMismatch(repo, PICKED)).toEqual(expected);
  });
});
