import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { checkFrameworkVersion } from '@services/detection/context';
import { PYTHON_AGENT_CONFIG } from '../python-wizard-agent';

describe('Python version check', () => {
  let tmp: string;
  let project: string;
  let marker: string;
  const write = (files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(project, name), content);
    }
  };
  const check = () =>
    checkFrameworkVersion(PYTHON_AGENT_CONFIG, {
      installDir: project,
      ci: false,
      debug: false,
      benchmark: false,
      yaraReport: false,
    });
  const unsupported = (current: string) => ({
    supported: {
      current,
      minimum: '3.8.0',
      docsUrl: PYTHON_AGENT_CONFIG.metadata.docsUrl,
    },
  });

  beforeEach(() => {
    tmp = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'python-version-')),
    );
    project = path.join(tmp, 'project');
    marker = path.join(tmp, 'ran');
    fs.mkdirSync(project);
    write({ 'requirements.txt': '' });
    // Any interpreter on PATH records that it ran and claims an old version,
    // as a shell script on POSIX and a .cmd shim on Windows.
    const tools = path.join(tmp, 'installed tools');
    fs.mkdirSync(tools);
    for (const name of ['python', 'python3', 'py']) {
      fs.writeFileSync(
        path.join(tools, name),
        `#!/bin/sh\necho ran > ${JSON.stringify(
          marker,
        )}\necho 'Python 3.7.0'\n`,
        { mode: 0o755 },
      );
      fs.writeFileSync(
        path.join(tools, `${name}.cmd`),
        `@echo ran> "${marker}"\r\n@echo Python 3.7.0\r\n`,
      );
    }
    vi.stubEnv('PATH', tools);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const neverRan = () => expect(fs.existsSync(marker)).toBe(false);
  const warning = () =>
    PYTHON_AGENT_CONFIG.detection.getVersionWarning?.({ installDir: project });

  it.each([
    ['.python-version', { '.python-version': '3.7.17\n' }, '3.7.17'],
    ['runtime.txt', { 'runtime.txt': 'python-3.6.15\n' }, '3.6.15'],
    [
      'Pipfile',
      {
        Pipfile:
          '[packages]\nflask = "*"\n\n[requires]\npython_version = "3.7"\n',
      },
      '3.7',
    ],
  ])('blocks a pinned %s below 3.8', async (_, files, current) => {
    write(files);
    expect(await check()).toEqual(unsupported(current));
    neverRan();
  });

  it.each([
    ['.python-version', { '.python-version': '3.12\n' }],
    ['runtime.txt', { 'runtime.txt': 'python-3.11.4\n' }],
    ['Pipfile', { Pipfile: '[requires]\npython_version = "3.11"\n' }],
  ])('passes a pinned %s at or above 3.8', async (_, files) => {
    write(files);
    expect(await check()).toEqual({ supported: true });
    neverRan();
  });

  it.each([
    ['a floor', '">=3.7"', '3.7'],
    ['an exact pin', "'==3.6.*'", '3.6'],
  ])(
    'passes a requires-python with %s below 3.8 and warns',
    async (_, spec, floor) => {
      write({
        'pyproject.toml': `[project]\nname = "app"\nrequires-python = ${spec}\n`,
      });
      expect(await check()).toEqual({ supported: true });
      expect(warning()).toContain(`requires-python allows Python ${floor}`);
      neverRan();
    },
  );

  it.each([
    ['a floor', '>=3.9, <4'],
    ['two floors', '>=3.9, >3.6'],
    ['no floor', '<4'],
  ])('passes a requires-python with %s and stays quiet', async (_, spec) => {
    write({
      'pyproject.toml': `[project]\nrequires-python = ${JSON.stringify(
        spec,
      )}\n`,
    });
    expect(await check()).toEqual({ supported: true });
    expect(warning()).toBeUndefined();
  });

  it.each([
    ['no version file', {}],
    [
      'requires-python outside [project]',
      { 'pyproject.toml': '[tool.other]\nrequires-python = ">=3.6"\n' },
    ],
    ['a path: version', { '.python-version': 'path:/opt/python/bin\n' }],
    ['a relative path', { '.python-version': '../3.6\n' }],
    ['an absolute path', { 'runtime.txt': 'python-/tmp/3.6\n' }],
    ['a named interpreter', { '.python-version': 'pypy3.6-7.3.3\n' }],
    ['a bare major in .python-version', { '.python-version': '3\n' }],
    ['a bare major in runtime.txt', { 'runtime.txt': 'python-3\n' }],
    [
      'a bare major in Pipfile',
      { Pipfile: '[requires]\npython_version = "3"\n' },
    ],
  ])('lets the run continue with %s', async (_, files) => {
    write(files);
    expect(await check()).toEqual({ supported: true });
    expect(warning()).toBeUndefined();
    neverRan();
  });

  it('passes a pinned 3.12 over a requires-python floor below 3.8', async () => {
    write({
      'pyproject.toml': '[project]\nrequires-python = ">=3.7"\n',
      '.python-version': '3.12\n',
    });
    expect(await check()).toEqual({ supported: true });
    expect(warning()).toBeUndefined();
  });

  it('blocks a pinned 3.7 over a requires-python floor above 3.8', async () => {
    write({
      'pyproject.toml': '[project]\nrequires-python = ">=3.9"\n',
      '.python-version': '3.7\n',
    });
    expect(await check()).toEqual(unsupported('3.7'));
  });

  it('reads the next pinned file past a bare major', async () => {
    write({ '.python-version': '3\n', 'runtime.txt': 'python-3.6.15\n' });
    expect(await check()).toEqual(unsupported('3.6.15'));
  });

  const posixIt = process.platform === 'win32' ? it.skip : it;

  posixIt.each([
    ['.python-version', '3.7\n'],
    ['runtime.txt', 'python-3.7.17\n'],
    ['Pipfile', '[requires]\npython_version = "3.7"\n'],
  ])('ignores a symlinked %s', async (name, content) => {
    const outside = path.join(tmp, 'outside');
    fs.writeFileSync(outside, content);
    fs.symlinkSync(outside, path.join(project, name));
    expect(await check()).toEqual({ supported: true });
  });

  posixIt('ignores a symlinked pyproject.toml', () => {
    const outside = path.join(tmp, 'outside');
    fs.writeFileSync(outside, '[project]\nrequires-python = ">=3.7"\n');
    fs.symlinkSync(outside, path.join(project, 'pyproject.toml'));
    expect(warning()).toBeUndefined();
  });

  it.each([
    ['a leading zero', '">=3.07"', '3.7'],
    ['a two-digit minor', '">=3.10, >=3.007"', null],
    ['an oversized part', '">=99999999999999999"', null],
  ])('reads a requires-python floor with %s', (_, spec, floor) => {
    write({ 'pyproject.toml': `[project]\nrequires-python = ${spec}\n` });
    if (floor) {
      expect(warning()).toContain(`requires-python allows Python ${floor},`);
    } else {
      expect(warning()).toBeUndefined();
    }
  });

  it('reads the next pinned file past an oversized version', async () => {
    write({
      '.python-version': '99999999999999999.1\n',
      'runtime.txt': 'python-3.6.15\n',
    });
    expect(await check()).toEqual(unsupported('3.6.15'));
  });

  it('ends a Pipfile table at an indented header', async () => {
    write({
      Pipfile: '[requires]\n\n  [tool.other]\n  python_version = "3.6"\n',
    });
    expect(await check()).toEqual({ supported: true });
  });

  it('takes .python-version over runtime.txt', async () => {
    write({ '.python-version': '3.12\n', 'runtime.txt': 'python-3.6.15\n' });
    expect(await check()).toEqual({ supported: true });
  });
});

describe('Python detection', () => {
  let project: string;
  const write = (files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(project, name)), { recursive: true });
      fs.writeFileSync(path.join(project, name), content);
    }
  };
  const detect = () =>
    PYTHON_AGENT_CONFIG.detection.detect({ installDir: project });

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'python-detect-'));
  });

  afterEach(() => {
    fs.rmSync(project, { recursive: true, force: true });
  });

  it.each(['tests/browser/requirements.txt', 'test/requirements.txt'])(
    'ignores a JavaScript app whose only Python manifest is %s',
    async (manifest) => {
      write({ 'package.json': '{"name":"app"}', [manifest]: 'pytest\n' });
      expect(await detect()).toBe(false);
    },
  );

  it.each(['requirements.txt', 'backend/requirements.txt'])(
    'detects a project with %s',
    async (manifest) => {
      write({ [manifest]: 'requests\n' });
      expect(await detect()).toBe(true);
    },
  );
});
