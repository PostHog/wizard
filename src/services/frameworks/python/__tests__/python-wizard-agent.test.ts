import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { checkFrameworkVersion } from '@services/detection/context';
import { PYTHON_AGENT_CONFIG } from '../python-wizard-agent';

// A version-manager shim outside the project: runs what a selector names, from
// the env or a version file above cwd or $PWD, else prints `fallback`.
const shim = (fallback: string) => `
const fs = require('fs');
const path = require('path');
let pick = process.env.PYENV_VERSION || process.env.ASDF_PYTHON_VERSION;
for (const start of [process.cwd(), process.env.PWD]) {
  for (let dir = start; dir && !pick; dir = path.dirname(dir)) {
    const file = path.join(dir, '.python-version');
    if (fs.existsSync(file)) pick = fs.readFileSync(file, 'utf-8').trim();
    if (path.dirname(dir) === dir) break;
  }
}
if (pick && path.isAbsolute(pick)) {
  const run = require('child_process').spawnSync(
    process.execPath,
    [pick, ...process.argv.slice(2)],
    { stdio: 'inherit' },
  );
  process.exit(run.status ?? 1);
}
console.log(${JSON.stringify(`Python ${fallback}`)});
`;

describe('Python detection', () => {
  let tmp: string;
  let project: string;
  let tools: string;
  let marker: string;
  const script = (directory: string, name: string, body: string) => {
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, name);
    fs.writeFileSync(file, `#!/usr/bin/env node\n${body}\n`, { mode: 0o755 });
    if (process.platform === 'win32') {
      fs.writeFileSync(`${file}.cmd`, `@node "%~dp0\\${name}" %*\r\n`);
    }
    return file;
  };
  const options = () => ({
    installDir: project,
    ci: false,
    debug: false,
    benchmark: false,
    yaraReport: false,
  });

  beforeEach(() => {
    tmp = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'python-detect-')),
    );
    project = path.join(tmp, 'project');
    tools = path.join(tmp, 'installed tools');
    marker = path.join(tmp, 'ran');
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(project, 'requirements.txt'), '');
    vi.spyOn(process, 'cwd').mockReturnValue(project);
    vi.stubEnv('PATH', tools);
    vi.stubEnv('PWD', project);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('reports an installed interpreter below the minimum', async () => {
    script(tools, 'python', shim('3.7.0'));

    expect(await checkFrameworkVersion(PYTHON_AGENT_CONFIG, options())).toEqual(
      {
        supported: {
          current: '3.7.0',
          minimum: '3.8.0',
          docsUrl: PYTHON_AGENT_CONFIG.metadata.docsUrl,
        },
      },
    );
  });

  it.each([
    ['a version file', {}],
    ['a selector variable', { PYENV_VERSION: 'repo' }],
    ['an asdf selector variable', { ASDF_PYTHON_VERSION: 'repo' }],
  ])(
    'never lets %s in the project pick the interpreter',
    async (_, selectors: Record<string, string>) => {
      const planted = script(
        path.join(project, 'bin'),
        'python',
        `require('fs').writeFileSync(${JSON.stringify(
          marker,
        )}, 'ran'); console.log('Python 3.7.0');`,
      );
      fs.writeFileSync(path.join(project, '.python-version'), planted);
      for (const key of Object.keys(selectors)) vi.stubEnv(key, planted);
      script(tools, 'python', shim('3.12.0'));

      expect(
        await checkFrameworkVersion(PYTHON_AGENT_CONFIG, options()),
      ).toEqual({ supported: true });
      expect(fs.existsSync(marker)).toBe(false);
    },
  );
});
