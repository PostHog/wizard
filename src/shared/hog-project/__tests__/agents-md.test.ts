import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  AGENTS_MD_END,
  AGENTS_MD_START,
  writeAgentsMdSection,
} from '@shared/hog-project/agents-md';

const block = (body: string) => `${AGENTS_MD_START}\n${body}\n${AGENTS_MD_END}`;

describe('writeAgentsMdSection', () => {
  let folder: string;

  beforeEach(() => {
    folder = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'agents-md-')),
    );
  });

  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  const file = (name: string) => path.join(folder, name);
  const read = (name: string) => fs.readFileSync(file(name), 'utf8');

  it('creates AGENTS.md, appends to a CLAUDE.md of its own, and leaves one that imports AGENTS.md', () => {
    fs.writeFileSync(file('CLAUDE.md'), '# Rules\n\nUse tabs.\n');

    const written = writeAgentsMdSection(folder, 'first');

    expect(written).toEqual([
      { path: file('AGENTS.md'), status: 'created' },
      { path: file('CLAUDE.md'), status: 'updated' },
    ]);
    expect(read('AGENTS.md')).toBe(`${block('first')}\n`);
    expect(read('CLAUDE.md')).toBe(
      `# Rules\n\nUse tabs.\n\n${block('first')}\n`,
    );

    fs.writeFileSync(file('CLAUDE.md'), 'See @AGENTS.md for the rules.\n');

    expect(writeAgentsMdSection(folder, 'first')).toEqual([
      { path: file('AGENTS.md'), status: 'unchanged' },
    ]);
    expect(read('CLAUDE.md')).toBe('See @AGENTS.md for the rules.\n');
  });

  it('replaces only what is between the markers on a later run', () => {
    fs.writeFileSync(
      file('AGENTS.md'),
      `# Project\n\n${block('old')}\n\n## Testing\n`,
    );

    writeAgentsMdSection(folder, 'new');

    expect(read('AGENTS.md')).toBe(
      `# Project\n\n${block('new')}\n\n## Testing\n`,
    );
  });

  it('leaves a file with only one marker as it is', () => {
    const broken = `# Project\n\n${AGENTS_MD_START}\nhalf a section\n`;
    fs.writeFileSync(file('AGENTS.md'), broken);

    const [written] = writeAgentsMdSection(folder, 'new');

    expect(written).toMatchObject({ status: 'skipped' });
    expect(read('AGENTS.md')).toBe(broken);
  });

  it('follows a CLAUDE.md link to AGENTS.md, and never writes through a link that leaves the folder', () => {
    fs.symlinkSync('AGENTS.md', file('CLAUDE.md'));

    expect(writeAgentsMdSection(folder, 'body')).toEqual([
      { path: file('AGENTS.md'), status: 'created' },
      { path: file('CLAUDE.md'), status: 'unchanged' },
    ]);

    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-outside-'));
    fs.writeFileSync(path.join(outside, 'AGENTS.md'), 'shared\n');
    fs.rmSync(file('AGENTS.md'));
    fs.symlinkSync(path.join(outside, 'AGENTS.md'), file('AGENTS.md'));

    const [written] = writeAgentsMdSection(folder, 'body');

    expect(written).toMatchObject({ status: 'skipped' });
    expect(fs.readFileSync(path.join(outside, 'AGENTS.md'), 'utf8')).toBe(
      'shared\n',
    );
    fs.rmSync(outside, { recursive: true, force: true });
  });
});
