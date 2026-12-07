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
    // Any interpreter on PATH records that it ran and claims an old version.
    const tools = path.join(tmp, 'installed tools');
    fs.mkdirSync(tools);
    for (const name of ['python', 'python3']) {
      const file = path.join(tools, name);
      fs.writeFileSync(
        file,
        `#!/bin/sh\necho ran > ${JSON.stringify(
          marker,
        )}\necho 'Python 3.7.0'\n`,
        { mode: 0o755 },
      );
    }
    vi.stubEnv('PATH', tools);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const neverRan = () => expect(fs.existsSync(marker)).toBe(false);

  it.each([
    [
      'pyproject.toml floor',
      {
        'pyproject.toml':
          '[project]\nname = "app"\nrequires-python = ">=3.7"\n',
      },
      '3.7',
    ],
    [
      'pyproject.toml exact pin',
      { 'pyproject.toml': "[project]\nrequires-python = '==3.6.*'\n" },
      '3.6',
    ],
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
  ])('blocks a %s below 3.8', async (_, files, current) => {
    write(files);
    expect(await check()).toEqual(unsupported(current));
    neverRan();
  });

  it.each([
    [
      'pyproject.toml floor',
      { 'pyproject.toml': '[project]\nrequires-python = ">=3.9, <4"\n' },
    ],
    [
      'pyproject.toml highest floor',
      { 'pyproject.toml': '[project]\nrequires-python = ">=3.9, >3.6"\n' },
    ],
    ['.python-version', { '.python-version': '3.12\n' }],
    ['runtime.txt', { 'runtime.txt': 'python-3.11.4\n' }],
    ['Pipfile', { Pipfile: '[requires]\npython_version = "3.11"\n' }],
  ])('passes a %s at or above 3.8', async (_, files) => {
    write(files);
    expect(await check()).toEqual({ supported: true });
    neverRan();
  });

  it.each([
    ['no version file', {}],
    [
      'a range with no floor',
      { 'pyproject.toml': '[project]\nrequires-python = "<4"\n' },
    ],
    [
      'requires-python outside [project]',
      { 'pyproject.toml': '[tool.other]\nrequires-python = ">=3.6"\n' },
    ],
    ['a path: version', { '.python-version': 'path:/opt/python/bin\n' }],
    ['a relative path', { '.python-version': '../3.6\n' }],
    ['an absolute path', { 'runtime.txt': 'python-/tmp/3.6\n' }],
    ['a named interpreter', { '.python-version': 'pypy3.6-7.3.3\n' }],
  ])('lets the run continue with %s', async (_, files) => {
    write(files);
    expect(await check()).toEqual({ supported: true });
    neverRan();
  });

  it('reads the next file when pyproject.toml leaves the version open', async () => {
    write({
      'pyproject.toml': '[project]\nrequires-python = "<4"\n',
      '.python-version': '3.7\n',
    });
    expect(await check()).toEqual(unsupported('3.7'));
  });

  it('takes pyproject.toml over .python-version when both settle it', async () => {
    write({
      'pyproject.toml': '[project]\nrequires-python = ">=3.9"\n',
      '.python-version': '3.7\n',
    });
    expect(await check()).toEqual({ supported: true });
  });
});
