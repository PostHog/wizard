import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runsOnBun } from '../utils';

describe('runsOnBun', () => {
  let project: string;

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'node-runtime-'));
  });

  afterEach(() => {
    fs.rmSync(project, { recursive: true, force: true });
  });

  it.each([
    ['bun src/index.ts'],
    ['bun --watch src/index.ts'],
    ['bun run src/server.tsx'],
    ['bun build ./src/index.ts --compile --outfile=dist/app'],
    ['tsc --noEmit && bun dist/index.js'],
  ])('reads a Bun runtime from the script %s', (script) => {
    expect(runsOnBun(project, { scripts: { start: script } })).toBe(true);
  });

  it.each([
    ['node dist/index.js'],
    ['bun run build'],
    ['bun install && tsc'],
    ['bunx prisma generate'],
  ])('reads no Bun runtime from the script %s', (script) => {
    expect(runsOnBun(project, { scripts: { start: script } })).toBe(false);
  });

  it('reads a Bun runtime from @types/bun', () => {
    expect(
      runsOnBun(project, { devDependencies: { '@types/bun': '1.4.5' } }),
    ).toBe(true);
  });

  it('reads a Bun runtime from bunfig.toml', () => {
    fs.writeFileSync(path.join(project, 'bunfig.toml'), '');
    expect(runsOnBun(project, {})).toBe(true);
  });

  it('reads no Bun runtime from a bun.lock alone', () => {
    fs.writeFileSync(path.join(project, 'bun.lock'), '');
    expect(runsOnBun(project, { scripts: { start: 'node index.js' } })).toBe(
      false,
    );
  });
});
