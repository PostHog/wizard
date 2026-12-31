import fs from 'fs';
import os from 'os';
import path from 'path';
import { appBuildEnv } from '../app-build-env';

describe('appBuildEnv', () => {
  it("passes the app's env files and the shell basics, but no host secret", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-build-env-'));
    fs.writeFileSync(
      path.join(root, '.env.local'),
      'POSTHOG_API_KEY="from-app"\n',
    );

    const env = appBuildEnv(root, {
      PATH: '/usr/bin',
      HOME: '/home/ci',
      POSTHOG_API_KEY: 'from-host',
      GITHUB_TOKEN: 'host-token',
    });

    expect(env).toEqual({
      CI: 'true',
      PATH: '/usr/bin',
      HOME: '/home/ci',
      POSTHOG_API_KEY: 'from-app',
    });
    fs.rmSync(root, { recursive: true, force: true });
  });
});
