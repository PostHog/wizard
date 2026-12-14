import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { writeJsonAtomic } from '../atomic-ledger';

describe('writeJsonAtomic', () => {
  let root: string;
  let project: string;
  let outside: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-ledger-'));
    project = path.join(root, 'project');
    outside = path.join(root, 'outside.txt');
    fs.mkdirSync(project);
    fs.writeFileSync(outside, 'untouched');
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('writes the JSON and leaves no temporary file behind', () => {
    const target = path.join(project, 'ledger.json');

    writeJsonAtomic(target, { a: 1 });

    expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual({ a: 1 });
    expect(fs.readdirSync(project)).toEqual(['ledger.json']);
  });

  it('never writes through a link planted at the old fixed temp name', () => {
    const target = path.join(project, 'ledger.json');
    fs.symlinkSync(outside, `${target}.tmp`);

    writeJsonAtomic(target, { a: 1 });

    expect(fs.readFileSync(outside, 'utf8')).toBe('untouched');
    expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual({ a: 1 });
    expect(fs.lstatSync(target).isFile()).toBe(true);
  });

  it('refuses a destination that is a link', () => {
    const target = path.join(project, 'ledger.json');
    fs.symlinkSync(outside, target);

    expect(() => writeJsonAtomic(target, { a: 1 })).toThrow(
      /not a regular file/,
    );

    expect(fs.readFileSync(outside, 'utf8')).toBe('untouched');
    expect(fs.lstatSync(target).isSymbolicLink()).toBe(true);
  });

  it('keeps the mode of the file it replaces', () => {
    const target = path.join(project, 'ledger.json');
    fs.writeFileSync(target, '[]', { mode: 0o640 });
    fs.chmodSync(target, 0o640);

    writeJsonAtomic(target, { a: 1 });

    expect(fs.statSync(target).mode & 0o777).toBe(0o640);
  });
});
