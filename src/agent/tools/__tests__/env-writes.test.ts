// What set_env_values writes where Git would commit it, and what it refuses outright.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { createSecretVault } from '@shared/secret-vault';
import { readNeedsAttention } from '@utils/needs-attention';
import type { AgentProgress } from '../../progress';
import { warnOfExposedSecrets } from '../handoff';
import {
  createEnvWriteRun,
  exposedSecretFiles,
  setEnvValues,
  type EnvWriteRun,
} from '../tools';

const SECRET = 'phx_supersecret';

const dirs: string[] = [];
const tmp = (): string => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'env-w-')));
  dirs.push(dir);
  return dir;
};
const git = (dir: string, ...args: string[]) =>
  execFileSync('git', args, { cwd: dir }).toString();
const repo = (): string => {
  const dir = tmp();
  git(dir, 'init', '-q');
  return dir;
};
/** A file Git tracks, the way a `.env` committed on purpose is. */
const track = (dir: string, file: string, content: string) => {
  fs.writeFileSync(path.join(dir, file), content);
  git(dir, 'add', '-f', file);
};
const read = (dir: string, file: string) =>
  fs.readFileSync(path.join(dir, file), 'utf8');

/** A self-hosted run: its own token, hosts and project ID are the only public values. */
const run = (): EnvWriteRun =>
  createEnvWriteRun({
    projectApiKey: 'phc_runtoken',
    projectId: 12345,
    host: {
      apiHost: 'http://localhost:8000',
      appHost: 'https://us.posthog.com/',
    },
  });
const set = (
  dir: string,
  filePath: string,
  values: Record<string, string>,
  state: EnvWriteRun = run(),
) => setEnvValues(dir, filePath, values, createSecretVault(), state);

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('set_env_values names', () => {
  it('refuses a template asked for in another case', () => {
    const dir = repo();
    track(dir, '.env.example', 'A=\n');

    const result = set(dir, '.env.EXAMPLE', { SECRET });

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/committed template/);
    expect(read(dir, '.env.example')).toBe('A=\n');
  });

  it('skips a secret for a tracked env file asked for in another case', () => {
    const dir = repo();
    track(dir, '.env.production', 'A=1\n');

    const result = set(dir, '.env.PRODUCTION', { S: SECRET });

    expect(result.text).toContain('Skipped S');
    expect(read(dir, '.env.production')).toBe('A=1\n');
    expect(fs.readdirSync(dir)).not.toContain('.env.PRODUCTION');
  });

  it('refuses .ENV, which is not an env file name', () => {
    const result = set(repo(), '.ENV', { S: SECRET });

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/is not an env file/);
  });

  it.each([
    'SECRET=phx_supersecret\nPOSTHOG_PROJECT_ID',
    'A B',
    'A-B',
    '1A',
    '',
  ])('refuses the key %j and writes nothing', (key) => {
    const dir = repo();
    track(dir, '.env', 'X=1\n');

    const result = set(dir, '.env', { [key]: '12345' });

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/env var name/);
    expect(read(dir, '.env')).toBe('X=1\n');
  });
});

describe('set_env_values in a file Git would commit', () => {
  it('skips a secret dressed in a public shape', () => {
    const dir = repo();
    track(dir, '.env', 'X=1\n');

    const result = set(dir, '.env', {
      K: 'phc_phx_supersecret',
      H: 'https://phxsupersecret.evil.com',
      N: '999',
    });

    expect(result.text).toContain('Skipped K, H, N');
    expect(result.text).toContain('Needs your attention');
    expect(read(dir, '.env')).toBe('X=1\n');
  });

  it("writes the run's own token, hosts and project ID", () => {
    const dir = repo();
    track(dir, '.env', 'X=1\n');

    const result = set(dir, '.env', {
      TOKEN: 'phc_runtoken',
      HOST: 'http://localhost:8000',
      UI_HOST: 'https://us.posthog.com',
      PROJECT_ID: '12345',
    });

    expect(result.text).not.toContain('Skipped');
    expect(read(dir, '.env')).toBe(
      'X=1\nTOKEN=phc_runtoken\nHOST=http://localhost:8000\nUI_HOST=https://us.posthog.com\nPROJECT_ID=12345\n',
    );
  });

  it('skips a secret for a tracked file with a broken .git planted beside it', () => {
    const dir = repo();
    fs.mkdirSync(path.join(dir, 'apps', 'web'), { recursive: true });
    track(dir, 'apps/web/.env', 'A=1\n');
    fs.writeFileSync(path.join(dir, 'apps', 'web', '.git'), 'gitdir: /nope\n');
    const state = run();

    const result = set(dir, 'apps/web/.env', { S: SECRET }, state);

    expect(result.text).toContain('Skipped S');
    expect(read(dir, 'apps/web/.env')).toBe('A=1\n');
    expect(state.secretFiles.size).toBe(0);
  });

  it('skips a secret for a file that a repo nested in the project tracks', () => {
    const dir = repo();
    fs.writeFileSync(path.join(dir, '.gitignore'), '.env\n');
    const inner = path.join(dir, 'inner');
    fs.mkdirSync(inner);
    git(inner, 'init', '-q');
    track(inner, '.env', 'A=1\n');

    const result = set(dir, 'inner/.env', { S: SECRET });

    expect(result.text).toContain('Skipped S');
    expect(read(dir, 'inner/.env')).toBe('A=1\n');
  });

  it('skips a secret when the only .git entry is broken, which is no proof of no repo', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, '.git'), 'gitdir: /nope\n');

    const result = set(dir, '.env', { S: SECRET });

    expect(result.text).toContain('Skipped S');
    expect(fs.existsSync(path.join(dir, '.env'))).toBe(false);
  });

  it("writes the run's host with a trailing slash", () => {
    const dir = repo();
    track(dir, '.env', 'X=1\n');

    const result = set(dir, '.env', {
      HOST: 'http://localhost:8000/',
      UI_HOST: 'https://us.posthog.com/',
    });

    expect(result.text).not.toContain('Skipped');
    expect(read(dir, '.env')).toBe(
      'X=1\nHOST=http://localhost:8000/\nUI_HOST=https://us.posthog.com/\n',
    );
  });

  it('skips a secret where a nested .gitignore un-ignores the file', () => {
    const dir = repo();
    fs.mkdirSync(path.join(dir, 'app'));
    fs.writeFileSync(path.join(dir, 'app', '.gitignore'), '.env\n!.env\n');

    const result = set(dir, 'app/.env', { S: SECRET });

    expect(result.text).toContain('Skipped S');
    expect(fs.existsSync(path.join(dir, 'app', '.env'))).toBe(false);
  });
});

describe('set_env_values in a file Git keeps out of a commit', () => {
  it('writes a secret once its own .gitignore line outranks a negation', () => {
    const dir = repo();
    fs.mkdirSync(path.join(dir, 'app'));
    fs.writeFileSync(path.join(dir, '.gitignore'), '.env\n');
    fs.writeFileSync(path.join(dir, 'app', '.gitignore'), '!.env\n');

    set(dir, 'app/.env', { S: SECRET });

    expect(read(dir, 'app/.env')).toBe(`S=${SECRET}\n`);
    expect(git(dir, 'status', '--porcelain', '-uall')).not.toContain(
      'app/.env',
    );
  });

  it('writes a secret into a repo nested in a project that has none of its own', () => {
    const dir = tmp();
    const inner = path.join(dir, 'inner');
    fs.mkdirSync(inner);
    git(inner, 'init', '-q');

    set(dir, 'inner/.env', { S: SECRET });

    expect(read(dir, 'inner/.env')).toBe(`S=${SECRET}\n`);
    expect(git(inner, 'status', '--porcelain', '-uall')).not.toContain(
      '.env\n',
    );
  });

  it('writes a secret in a project with no Git repo', () => {
    const dir = tmp();

    const result = set(dir, '.env', { S: SECRET });

    expect(result.text).not.toContain('Skipped');
    expect(read(dir, '.env')).toBe(`S=${SECRET}\n`);
  });
});

describe('an env file Git stops ignoring after the write', () => {
  const ITEM = /wrote a secret to \.env, and Git no longer ignores/;

  /** A repo whose ignored `.env` got a secret from `state`, before `.gitignore` is emptied. */
  const exposed = (state: EnvWriteRun): string => {
    const dir = repo();
    set(dir, '.env', { S: SECRET }, state);
    expect(exposedSecretFiles(state)).toEqual([]);
    fs.writeFileSync(path.join(dir, '.gitignore'), '');
    return dir;
  };

  it('is reported, and so is one Git starts tracking', () => {
    const state = run();
    const dir = exposed(state);
    expect(exposedSecretFiles(state)).toEqual(['.env']);

    fs.writeFileSync(path.join(dir, '.gitignore'), '.env\n');
    expect(exposedSecretFiles(state)).toEqual([]);
    git(dir, 'add', '-f', '.env');
    expect(exposedSecretFiles(state)).toEqual(['.env']);
  });

  it('is not reported when it only holds public values', () => {
    const state = run();
    const dir = repo();
    set(dir, '.env', { TOKEN: 'phc_runtoken' }, state);
    fs.writeFileSync(path.join(dir, '.gitignore'), '');

    expect(exposedSecretFiles(state)).toEqual([]);
  });

  it('opens the published handoff with a warning', () => {
    const state = run();
    const dir = exposed(state);
    const events: AgentProgress[] = [];

    warnOfExposedSecrets(
      state,
      '# Report\n\n> ⚠️ **Needs your attention**\n> - Restart the app.\n\nDone.\n',
      path.join(dir, 'report.md'),
      (event) => events.push(event),
    );

    expect(events).toHaveLength(1);
    const [event] = events;
    if (event.kind !== 'handoff') throw new Error('expected a handoff');
    expect(readNeedsAttention(event.text)).toEqual([
      expect.stringMatching(ITEM),
      'Restart the app.',
    ]);
    expect(event.text).not.toContain(SECRET);
  });

  it('opens the report file with a warning when no handoff was published', () => {
    const state = run();
    const dir = exposed(state);
    const report = path.join(dir, 'report.md');
    fs.writeFileSync(report, '# Report\n\nDone.\n');
    const emit = vi.fn();

    warnOfExposedSecrets(state, undefined, report, emit);

    expect(emit).not.toHaveBeenCalled();
    expect(readNeedsAttention(fs.readFileSync(report, 'utf8'))).toEqual([
      expect.stringMatching(ITEM),
    ]);
    expect(fs.readFileSync(report, 'utf8')).toMatch(/^# Report\n\n> ⚠️/);
  });

  it('says nothing while the file stays ignored', () => {
    const state = run();
    const dir = repo();
    set(dir, '.env', { S: SECRET }, state);
    const emit = vi.fn();

    warnOfExposedSecrets(state, '# Report\n', path.join(dir, 'r.md'), emit);

    expect(emit).not.toHaveBeenCalled();
  });
});
