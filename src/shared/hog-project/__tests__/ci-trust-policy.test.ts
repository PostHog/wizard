import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import axios from 'axios';

import {
  findCiTrustTarget,
  requestCiTrust,
  type CiTrustTarget,
} from '@shared/hog-project/ci-trust-policy';
import { findHog } from '@shared/hog-project/hog-install';

vi.mock('@utils/analytics');
vi.mock('axios');
vi.mock(import('@shared/hog-project/hog-install'), async (importOriginal) => ({
  ...(await importOriginal()),
  findHog: vi.fn(() => null),
}));

const HOG_WORKFLOW = `on: push
jobs:
  upload:
    runs-on: ubuntu-latest
    permissions:
      id-token: write
    steps:
      - uses: PostHog/setup-hog@v1
      - run: hog error-tracking upload --directory build
`;

const CREDENTIALS = {
  accessToken: 'pha_example',
  projectId: 42,
  host: 'https://us.posthog.com',
  apiHost: 'https://us.i.posthog.com',
};

const TARGET: CiTrustTarget = {
  root: '/repo',
  repository: 'example-org/example-app',
  branch: 'trunk',
};

const BASE =
  'https://us.i.posthog.com/api/projects/42/workload_trust_policy_requests/';

describe('findCiTrustTarget', () => {
  let repo: string;

  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), text);
  };

  beforeEach(() => {
    repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ci-trust-')));
    git('init', '-q');
    git(
      'remote',
      'add',
      'origin',
      'git@github.com:example-org/example-app.git',
    );
  });

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it('finds the GitHub repository when a new workflow runs hog, from a nested project', () => {
    write('.github/workflows/upload.yml', HOG_WORKFLOW);
    write('apps/ios/README.md', '');

    expect(findCiTrustTarget(path.join(repo, 'apps', 'ios'))).toEqual({
      root: repo,
      repository: 'example-org/example-app',
      branch: 'main',
    });
  });

  it('asks only for a workflow this run changed, and only on GitHub', () => {
    write('.github/workflows/test.yml', 'on: push\njobs: {}\n');

    expect(findCiTrustTarget(repo)).toBeNull();

    write('.github/workflows/test.yml', HOG_WORKFLOW);
    git('add', '.');
    git(
      '-c',
      'user.name=Example',
      '-c',
      'user.email=dev@example.com',
      'commit',
      '-qm',
      'ci',
    );

    expect(findCiTrustTarget(repo)).toBeNull();

    write('.github/workflows/test.yml', `${HOG_WORKFLOW}# changed\n`);

    expect(findCiTrustTarget(repo)?.repository).toBe('example-org/example-app');

    git(
      'remote',
      'set-url',
      'origin',
      'https://gitlab.example.com/example-org/example-app.git',
    );

    expect(findCiTrustTarget(repo)).toBeNull();
  });
});

describe('requestCiTrust', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(findHog).mockReturnValue(null);
  });

  it('without hog, asks with the setup agent login for pushes to the branch', async () => {
    vi.mocked(axios.get).mockImplementation((url: string) =>
      Promise.resolve({
        data: url.endsWith('providers/')
          ? {
              supported: [
                {
                  key: 'github_actions',
                  name: 'GitHub Actions',
                  issuer: 'https://token.actions.githubusercontent.com',
                  required_presets: [],
                  condition_presets: [
                    {
                      key: 'branch_push',
                      conditions: {
                        ref: 'refs/heads/{value}',
                        event_name: 'push',
                      },
                      takes_value: true,
                      default_value: 'main',
                    },
                    {
                      key: 'environment',
                      conditions: { environment: '{value}' },
                      takes_value: true,
                      default_value: 'production',
                    },
                  ],
                },
              ],
            }
          : { subject: '123456', subject_name: 'example-org/example-app' },
      }),
    );
    vi.mocked(axios.post).mockResolvedValue({
      data: {
        status: 'pending',
        approval_url: 'https://us.posthog.com/approve/example',
        can_approve: false,
        approvers: ['Ada Example'],
      },
    });

    const request = await requestCiTrust(TARGET, CREDENTIALS);

    expect(vi.mocked(axios.get).mock.calls[1][0]).toBe(
      `${BASE}resolve_subject/?issuer=https%3A%2F%2Ftoken.actions.githubusercontent.com&subject_name=example-org%2Fexample-app&condition=ref%3Drefs%2Fheads%2Ftrunk&condition=event_name%3Dpush`,
    );
    expect(axios.post).toHaveBeenCalledWith(
      BASE,
      {
        name: 'example-org/example-app on GitHub Actions',
        issuer: 'https://token.actions.githubusercontent.com',
        subject: '123456',
        subject_name: 'example-org/example-app',
        conditions: { ref: 'refs/heads/trunk', event_name: 'push' },
        scopes: ['error_tracking:write'],
      },
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer pha_example',
        }) as unknown,
      }),
    );
    expect(request).toEqual({
      status: 'pending',
      repository: 'example-org/example-app',
      approvalUrl: 'https://us.posthog.com/approve/example',
      canApprove: false,
      approvers: ['Ada Example'],
    });
  });

  it('names the hog command to run by hand when PostHog refuses', async () => {
    vi.mocked(axios.get).mockRejectedValue(
      Object.assign(new Error('Request failed'), {
        isAxiosError: true,
        response: { status: 403 },
      }),
    );
    vi.mocked(axios.isAxiosError).mockReturnValue(true);

    const request = await requestCiTrust(TARGET, CREDENTIALS);

    expect(request).toEqual({
      status: 'failed',
      repository: 'example-org/example-app',
      reason: "the setup agent's login can't ask for it",
      command:
        'hog ci setup --scope error_tracking:write --preset branch_push=trunk',
    });
  });

  it('with hog, runs hog ci setup pinned to the project and sends no request itself', async () => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-hog-'));
    const hog = path.join(bin, 'hog');
    fs.writeFileSync(
      hog,
      `#!/bin/sh\nprintf '{"status":"pending","url":"https://us.posthog.com/approve/%s/%s","canApprove":true}' "$HOG_PROJECT_ID" "$(echo "$*" | tr ' ' '+')"\n`,
      { mode: 0o755 },
    );
    vi.mocked(findHog).mockReturnValue({
      executable: hog,
      prefixArgs: [],
      env: { PATH: '/usr/bin:/bin' },
    });

    const request = await requestCiTrust({ ...TARGET, root: bin }, CREDENTIALS);

    expect(request).toEqual({
      status: 'pending',
      repository: 'example-org/example-app',
      approvalUrl:
        'https://us.posthog.com/approve/42/ci+setup+-o+json+--scope+error_tracking:write+--preset+branch_push=trunk',
      canApprove: true,
      approvers: [],
    });
    expect(axios.get).not.toHaveBeenCalled();

    fs.rmSync(bin, { recursive: true, force: true });
  });
});
