import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { checkFrameworkVersion } from '@services/detection/context';
import { PYTHON_AGENT_CONFIG } from '../python-wizard-agent';

describe('Python detection', () => {
  let tmp: string;
  let project: string;
  let marker: string;

  beforeEach(() => {
    tmp = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'python-detect-')),
    );
    project = path.join(tmp, 'project');
    const tools = path.join(tmp, 'installed tools');
    marker = path.join(tmp, 'ran');
    fs.mkdirSync(project);
    fs.mkdirSync(tools);
    fs.writeFileSync(path.join(project, 'requirements.txt'), '');
    // An interpreter outside the project passes the trust check, yet a
    // version-manager shim like it can still pick what runs from the cwd.
    for (const name of ['python', 'python3']) {
      const file = path.join(tools, name);
      fs.writeFileSync(
        file,
        `#!/usr/bin/env node\nrequire('fs').writeFileSync(${JSON.stringify(
          marker,
        )}, process.cwd()); console.log('Python 3.7.0');\n`,
        { mode: 0o755 },
      );
      if (process.platform === 'win32') {
        fs.writeFileSync(`${file}.cmd`, `@node "%~dp0\\${name}" %*\r\n`);
      }
    }
    vi.stubEnv('PATH', tools);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('passes the version check without running an interpreter', async () => {
    const result = await checkFrameworkVersion(PYTHON_AGENT_CONFIG, {
      installDir: project,
      ci: false,
      debug: false,
      benchmark: false,
      yaraReport: false,
    });

    expect(result).toEqual({ supported: true });
    expect(fs.existsSync(marker)).toBe(false);
  });
});
