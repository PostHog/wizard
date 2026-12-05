/**
 * Asking PostHog to trust a repository's GitHub Actions jobs, so a job that
 * runs hog, the PostHog command line, gets a short-lived token from its OIDC
 * token instead of a stored key. An organization admin approves the request.
 * hog asks through `hog ci setup` when it is installed and logged in to the
 * project. Otherwise the setup agent sends the same requests with its own login.
 */
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

import axios from 'axios';
import { z } from 'zod';

import { WIZARD_USER_AGENT } from '@shared/constants';
import { findTrustedBinary, trustedCommandEnv } from '@shared/trusted-command';
import { findHog } from './hog-install';

/** Where a program leaves its `CiTrustRequest` for the TUI, in the session's framework context. */
export const CI_TRUST_CONTEXT_KEY = 'ciTrustRequest';

/** The scope a job needs to upload source maps and symbols. */
export const CI_TRUST_SCOPE = 'error_tracking:write';

const PROVIDER = 'github_actions';
const RUN_PRESET = 'branch_push';
const PRESET_VALUE = '{value}';
const DEFAULT_BRANCH = 'main';
const WORKFLOWS = path.join('.github', 'workflows');

// hog's own pattern for a GitHub remote, with or without credentials, over HTTPS or SSH.
const GITHUB_REMOTE =
  /^(?:[a-z+]+:\/\/(?:[^@/]*@)?github\.com(?::\d+)?\/|(?:[^@:/]+@)?github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i;

// A workflow step that runs hog, or the action that installs it.
const RUNS_HOG = /(?:^|[\s'"`|;&(])hog\s+[a-z]|posthog\/setup-hog/im;

const HOG_TIMEOUT_MS = 60_000;

export type CiTrustTarget = {
  /** The repository's root folder. */
  root: string;
  /** owner/repo on GitHub. */
  repository: string;
  /** The branch whose pushes may get a token. */
  branch: string;
};

export type CiTrustRequest =
  | {
      status: 'pending';
      repository: string;
      approvalUrl: string;
      /** Whether the person who ran the setup agent may approve it. */
      canApprove: boolean;
      /** The organization admins who can approve it, when the person can't. */
      approvers: string[];
    }
  | { status: 'approved'; repository: string }
  | { status: 'failed'; repository: string; reason: string; command: string };

export type CiTrustCredentials = {
  accessToken: string;
  projectId: number;
  /** The PostHog app host, like https://us.posthog.com. */
  host: string;
  /** Where API calls go. */
  apiHost: string;
};

// Only the end is trimmed: `git status --porcelain` starts a line with a space for a change that isn't staged.
function git(gitPath: string, args: string[], cwd: string): string | undefined {
  const result = spawnSync(gitPath, args, {
    cwd,
    env: trustedCommandEnv(cwd),
    encoding: 'utf-8',
    shell: false,
  });
  return result.status === 0 ? result.stdout.trimEnd() : undefined;
}

/** Paths in `git status --porcelain` output, the new path of a rename, without quotes. */
function changedPaths(status: string): string[] {
  return status
    .split('\n')
    .filter((line) => line.length > 3)
    .map((line) => line.slice(3).split(' -> ').pop() ?? '')
    .map((file) => file.replace(/^"(.*)"$/, '$1'));
}

/**
 * The GitHub repository to trust, when this run added or changed a GitHub
 * Actions workflow that runs hog. Null otherwise: no workflow runs hog, the
 * origin remote is not on GitHub, or git is missing.
 */
export function findCiTrustTarget(installDir: string): CiTrustTarget | null {
  const gitPath = findTrustedBinary('git', installDir);
  if (!gitPath) return null;

  const root = git(gitPath, ['rev-parse', '--show-toplevel'], installDir);
  if (!root) return null;

  const status = git(
    gitPath,
    ['status', '--porcelain', '--untracked-files=all', '--', WORKFLOWS],
    root,
  );
  const runsHog = changedPaths(status ?? '').some((file) => {
    if (!/\.ya?ml$/.test(file)) return false;
    try {
      return RUNS_HOG.test(fs.readFileSync(path.join(root, file), 'utf8'));
    } catch {
      return false;
    }
  });
  if (!runsHog) return null;

  const remote = git(gitPath, ['config', '--get', 'remote.origin.url'], root);
  const repository = remote?.match(GITHUB_REMOTE)?.[1];
  if (!repository) return null;

  const head = git(
    gitPath,
    ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'],
    root,
  );
  const branch = head?.replace(/^origin\//, '') || DEFAULT_BRANCH;
  return { root, repository, branch };
}

/** What a person runs to ask for the policy themselves. */
export function ciSetupCommand(target: CiTrustTarget): string {
  return `hog ci setup --scope ${CI_TRUST_SCOPE} --preset ${RUN_PRESET}=${target.branch}`;
}

const HogPending = z.object({
  status: z.literal('pending'),
  url: z.string(),
  canApprove: z.boolean().optional(),
  approverNames: z.array(z.string()).optional(),
});

const HogApproved = z.object({ status: z.literal('approved') });

/** `hog ci setup` with hog's own login for this project, or null when hog is missing or can't ask. */
function requestWithHog(
  target: CiTrustTarget,
  credentials: CiTrustCredentials,
): Promise<CiTrustRequest | null> {
  const hog = findHog(target.root);
  if (!hog) return Promise.resolve(null);

  return new Promise((resolve) => {
    let stdout = '';
    const child = spawn(
      hog.executable,
      [
        ...hog.prefixArgs,
        'ci',
        'setup',
        '-o',
        'json',
        '--scope',
        CI_TRUST_SCOPE,
        '--preset',
        `${RUN_PRESET}=${target.branch}`,
      ],
      {
        cwd: target.root,
        // Pins hog to this project's login, so it never asks in another project.
        env: {
          ...hog.env,
          HOG_HOST: credentials.host,
          HOG_PROJECT_ID: String(credentials.projectId),
        },
        stdio: ['ignore', 'pipe', 'ignore'],
        shell: false,
        timeout: HOG_TIMEOUT_MS,
      },
    );
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.once('error', () => resolve(null));
    child.once('close', () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(stdout);
      } catch {
        resolve(null);
        return;
      }

      const pending = HogPending.safeParse(parsed);
      if (pending.success) {
        resolve({
          status: 'pending',
          repository: target.repository,
          approvalUrl: pending.data.url,
          canApprove: pending.data.canApprove ?? false,
          approvers: pending.data.approverNames ?? [],
        });
        return;
      }
      resolve(
        HogApproved.safeParse(parsed).success
          ? { status: 'approved', repository: target.repository }
          : null,
      );
    });
  });
}

const Preset = z.object({
  key: z.string(),
  conditions: z.record(z.string(), z.string()),
  takes_value: z.boolean(),
  default_value: z.string(),
});

const Providers = z.object({
  supported: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      issuer: z.string(),
      condition_presets: z.array(Preset),
      required_presets: z.array(z.string()).default([]),
    }),
  ),
});

const ResolvedSubject = z.object({
  subject: z.string(),
  subject_name: z.string(),
});

const PolicyRequest = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'expired']),
  approval_url: z.string(),
  can_approve: z.boolean(),
  approvers: z.array(z.string()),
});

function presetConditions(
  preset: z.infer<typeof Preset>,
  value: string,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(preset.conditions).map(([claim, template]) => [
      claim,
      template.replace(PRESET_VALUE, () => value),
    ]),
  );
}

/** The same requests `hog ci setup` sends, with the setup agent's login. */
async function requestWithApi(
  target: CiTrustTarget,
  credentials: CiTrustCredentials,
): Promise<CiTrustRequest> {
  const base = `${credentials.apiHost.replace(/\/$/, '')}/api/projects/${
    credentials.projectId
  }/workload_trust_policy_requests/`;
  const config = {
    headers: {
      Authorization: `Bearer ${credentials.accessToken}`,
      'User-Agent': WIZARD_USER_AGENT,
    },
  };

  const providers = Providers.parse(
    (await axios.get(`${base}providers/`, config)).data,
  );
  const settings = providers.supported.find(
    (provider) => provider.key === PROVIDER,
  );
  if (!settings) {
    throw new Error("this PostHog doesn't support GitHub Actions yet");
  }

  // Required presets keep their defaults, and the run preset names the branch.
  const conditions: Record<string, string> = {};
  for (const preset of settings.condition_presets) {
    const required = settings.required_presets.includes(preset.key);
    if (!required && preset.key !== RUN_PRESET) continue;

    const value =
      preset.key === RUN_PRESET ? target.branch : preset.default_value;
    if (preset.takes_value && !value) {
      throw new Error(`PostHog needs a value for ${preset.key}`);
    }
    Object.assign(conditions, presetConditions(preset, value));
  }

  const query = new URLSearchParams({
    issuer: settings.issuer,
    subject_name: target.repository,
  });
  for (const [claim, value] of Object.entries(conditions)) {
    query.append('condition', `${claim}=${value}`);
  }
  const subject = ResolvedSubject.parse(
    (await axios.get(`${base}resolve_subject/?${query.toString()}`, config))
      .data,
  );

  const created = PolicyRequest.parse(
    (
      await axios.post(
        base,
        {
          name: `${subject.subject_name} on ${settings.name}`,
          issuer: settings.issuer,
          subject: subject.subject,
          subject_name: subject.subject_name,
          conditions,
          scopes: [CI_TRUST_SCOPE],
        },
        config,
      )
    ).data,
  );
  if (created.status === 'approved') {
    return { status: 'approved', repository: target.repository };
  }
  return {
    status: 'pending',
    repository: target.repository,
    approvalUrl: created.approval_url,
    canApprove: created.can_approve,
    approvers: created.approvers,
  };
}

function failureReason(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    if (status === 401 || status === 403) {
      return "the setup agent's login can't ask for it";
    }
    if (status === 404) {
      return "PostHog couldn't find the repository on GitHub";
    }
    return status ? `PostHog answered ${status}` : error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Ask PostHog to trust the repository's GitHub Actions jobs: with hog first, then with the setup agent's login. */
export async function requestCiTrust(
  target: CiTrustTarget,
  credentials: CiTrustCredentials,
): Promise<CiTrustRequest> {
  const viaHog = await requestWithHog(target, credentials);
  if (viaHog) return viaHog;

  try {
    return await requestWithApi(target, credentials);
  } catch (error) {
    return {
      status: 'failed',
      repository: target.repository,
      reason: failureReason(error),
      command: ciSetupCommand(target),
    };
  }
}
