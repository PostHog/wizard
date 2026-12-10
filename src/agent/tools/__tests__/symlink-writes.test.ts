// The project's own files are untrusted: a link committed to it must never redirect a tool's write.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import type { LLMProvider } from '@posthog/warlock';
import { createWizardPiTools } from '@agent/runner/harness/pi/tools';
import { createWizardToolsServer } from '../mcp';
import { createEnvWriteRun, type EnvWriteRun } from '../tools';

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  tool: ((
    name: string,
    description: string,
    inputSchema: unknown,
    handler: (args: unknown) => unknown,
  ) => ({ name, description, inputSchema, handler })) as never,
  createSdkMcpServer: (options: unknown) => options,
}));
vi.mock('../tools', async (original) => ({
  ...(await original<typeof import('../tools')>()),
  fetchSkillMenu: vi.fn().mockResolvedValue(null),
}));

const AUDIT_CHECKS_FILE = '.posthog-audit-checks.json';
const SKIPPED =
  /^Skipped: .* add these env var names .* by hand: POSTHOG_HOST\./;

type Invoke = (name: string, args: unknown) => Promise<string>;

const piFacade = (
  workingDirectory: string,
  envWrites?: EnvWriteRun,
): Invoke => {
  const tools = createWizardPiTools({
    workingDirectory,
    skillsBaseUrl: 'http://localhost:0',
    envWrites,
  });
  return async (name, args) => {
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`${name} not registered`);
    const result = (await (
      tool.execute as (id: string, args: unknown) => Promise<unknown>
    )('call-1', args)) as { content: [{ text: string }] };
    return result.content[0].text;
  };
};

const mcpFacade = async (
  workingDirectory: string,
  envWrites?: EnvWriteRun,
): Promise<Invoke> => {
  const server = (await createWizardToolsServer({
    workingDirectory,
    detectPackageManager: vi.fn(),
    skillsBaseUrl: 'http://localhost:0',
    triageProvider: {} as LLMProvider,
    envWrites,
  })) as unknown as {
    tools: { name: string; handler: (args: unknown) => Promise<unknown> }[];
  };
  return async (name, args) => {
    const tool = server.tools.find((t) => t.name === name);
    if (!tool) throw new Error(`${name} not registered`);
    const result = (await tool.handler(args)) as {
      content: [{ text: string }];
    };
    return result.content[0].text;
  };
};

/** Run a tool call, folding a thrown refusal into its message. */
const attempt = async (invoke: Invoke, name: string, args: unknown) => {
  try {
    return await invoke(name, args);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

const CHECK = {
  id: 'c1',
  area: 'events',
  label: 'Check one',
  status: 'pending',
};

describe.each([
  ['pi', (dir: string) => Promise.resolve(piFacade(dir))],
  ['mcp', mcpFacade],
])('%s facade writes with links planted in the project', (_name, make) => {
  let root: string;
  let project: string;
  let outsideDir: string;
  let outside: string;
  let invoke: Invoke;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(tmpdir(), 'wizard-symlink-writes-'));
    project = path.join(root, 'project');
    outsideDir = path.join(root, 'outside');
    outside = path.join(outsideDir, 'target.txt');
    fs.mkdirSync(project);
    fs.mkdirSync(outsideDir);
    fs.writeFileSync(outside, 'untouched\n');
    invoke = await make(project);
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const setEnv = (filePath: string) =>
    attempt(invoke, 'set_env_values', {
      filePath,
      values: { POSTHOG_HOST: 'https://us.posthog.com' },
    });

  it('skips an env file that links outside the project', async () => {
    fs.symlinkSync(outside, path.join(project, '.env'));

    expect(await setEnv('.env')).toMatch(SKIPPED);

    expect(fs.readFileSync(outside, 'utf8')).toBe('untouched\n');
  });

  it('skips an env file that links to a missing file outside the project', async () => {
    const missing = path.join(outsideDir, 'created.txt');
    fs.symlinkSync(missing, path.join(project, '.env'));

    expect(await setEnv('.env')).toMatch(SKIPPED);

    expect(fs.existsSync(missing)).toBe(false);
  });

  it('skips an env file under a folder that links outside the project', async () => {
    fs.symlinkSync(outsideDir, path.join(project, 'apps'));

    expect(await setEnv('apps/target.txt')).toMatch(SKIPPED);

    expect(fs.readFileSync(outside, 'utf8')).toBe('untouched\n');
  });

  it('refuses an env file that links to a committed template', async () => {
    const template = path.join(project, '.env.example');
    fs.writeFileSync(template, 'POSTHOG_HOST=\n');
    fs.symlinkSync('.env.example', path.join(project, '.env.local'));

    expect(await setEnv('.env.local')).toMatch(/committed template/);

    expect(fs.readFileSync(template, 'utf8')).toBe('POSTHOG_HOST=\n');
  });

  it('writes the real file behind a link that stays inside the project', async () => {
    fs.mkdirSync(path.join(project, 'config'));
    const real = path.join(project, 'config', '.env');
    fs.writeFileSync(real, 'A=1\n');
    fs.symlinkSync(path.join('config', '.env'), path.join(project, '.env'));

    await setEnv('.env');

    expect(fs.readFileSync(real, 'utf8')).toContain(
      'POSTHOG_HOST=https://us.posthog.com',
    );
    expect(fs.lstatSync(path.join(project, '.env')).isSymbolicLink()).toBe(
      true,
    );
  });

  it('skips the env write when .gitignore links outside the project', async () => {
    fs.symlinkSync(outside, path.join(project, '.gitignore'));

    expect(await setEnv('.env')).toMatch(SKIPPED);

    expect(fs.readFileSync(outside, 'utf8')).toBe('untouched\n');
    expect(fs.existsSync(path.join(project, '.env'))).toBe(false);
  });

  it('never writes the audit ledger through a link at the temp name', async () => {
    fs.symlinkSync(outside, path.join(project, `${AUDIT_CHECKS_FILE}.tmp`));

    await attempt(invoke, 'audit_seed_checks', { checks: [CHECK] });

    expect(fs.readFileSync(outside, 'utf8')).toBe('untouched\n');
    expect(fs.lstatSync(path.join(project, AUDIT_CHECKS_FILE)).isFile()).toBe(
      true,
    );
  });

  it('refuses an audit ledger that is a link', async () => {
    fs.symlinkSync(outside, path.join(project, AUDIT_CHECKS_FILE));

    await attempt(invoke, 'audit_seed_checks', { checks: [CHECK] });

    expect(fs.readFileSync(outside, 'utf8')).toBe('untouched\n');
  });
});

describe.each([
  [
    'pi',
    (dir: string, envWrites?: EnvWriteRun) =>
      Promise.resolve(piFacade(dir, envWrites)),
  ],
  ['mcp', mcpFacade],
])('%s facade env writes in a git monorepo', (_name, make) => {
  let root: string;
  let repo: string;
  let app: string;
  let invoke: Invoke;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(tmpdir(), 'wizard-symlink-monorepo-'));
    repo = path.join(root, 'repo');
    app = path.join(repo, 'apps', 'web');
    fs.mkdirSync(app, { recursive: true });
    execFileSync('git', ['init', '-q', repo]);
    invoke = await make(app);
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const setEnv = () =>
    attempt(invoke, 'set_env_values', {
      filePath: '.env',
      values: { POSTHOG_HOST: 'https://us.posthog.com' },
    });

  it('writes the repo root .env an app links to', async () => {
    fs.writeFileSync(path.join(repo, '.env'), 'A=1\n');
    fs.symlinkSync(path.join('..', '..', '.env'), path.join(app, '.env'));

    expect(await setEnv()).not.toMatch(SKIPPED);

    expect(fs.readFileSync(path.join(repo, '.env'), 'utf8')).toBe(
      'A=1\nPOSTHOG_HOST=https://us.posthog.com\n',
    );
    expect(fs.lstatSync(path.join(app, '.env')).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8')).toBe(
      '.env\n',
    );
    expect(fs.existsSync(path.join(app, '.gitignore'))).toBe(false);
  });

  it('creates the missing repo root .env an app links to', async () => {
    fs.symlinkSync(path.join('..', '..', '.env'), path.join(app, '.env'));

    expect(await setEnv()).not.toMatch(SKIPPED);

    expect(fs.readFileSync(path.join(repo, '.env'), 'utf8')).toBe(
      'POSTHOG_HOST=https://us.posthog.com\n',
    );
    expect(fs.lstatSync(path.join(app, '.env')).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8')).toBe(
      '.env\n',
    );
  });

  it('ignores the real file name beside the real file', async () => {
    fs.mkdirSync(path.join(repo, 'config'));
    fs.symlinkSync(
      path.join('..', '..', 'config', '.env.shared'),
      path.join(app, '.env'),
    );

    expect(await setEnv()).not.toMatch(SKIPPED);

    expect(
      fs.readFileSync(path.join(repo, 'config', '.env.shared'), 'utf8'),
    ).toBe('POSTHOG_HOST=https://us.posthog.com\n');
    expect(
      fs.readFileSync(path.join(repo, 'config', '.gitignore'), 'utf8'),
    ).toBe('.env.shared\n');
  });

  it('refuses a link to a file whose real name is not an env file', async () => {
    fs.mkdirSync(path.join(repo, 'config'));
    const config = path.join(repo, 'config', 'settings.json');
    fs.writeFileSync(config, '{}\n');
    fs.symlinkSync(
      path.join('..', '..', 'config', 'settings.json'),
      path.join(app, '.env'),
    );

    expect(await setEnv()).toMatch(/is not an env file/);

    expect(fs.readFileSync(config, 'utf8')).toBe('{}\n');
  });

  it("writes only the run's own values to a tracked .env", async () => {
    fs.writeFileSync(path.join(app, '.env'), 'A=1\n');
    execFileSync('git', ['add', '-f', '.env'], { cwd: app });
    const withRun = await make(
      app,
      createEnvWriteRun({
        projectApiKey: 'phc_run',
        projectId: 7,
        host: {
          apiHost: 'https://eu.i.posthog.com',
          appHost: 'https://eu.posthog.com',
        },
      }),
    );

    const message = await attempt(withRun, 'set_env_values', {
      filePath: '.env',
      values: { TOKEN: 'phc_run', OTHER: 'phc_other' },
    });

    expect(message).toContain('Skipped OTHER');
    expect(fs.readFileSync(path.join(app, '.env'), 'utf8')).toBe(
      'A=1\nTOKEN=phc_run\n',
    );
  });

  it('skips when the .gitignore beside the real file links out of the repo', async () => {
    const outside = path.join(root, 'outside.txt');
    fs.writeFileSync(outside, 'untouched\n');
    fs.writeFileSync(path.join(repo, '.env'), 'A=1\n');
    fs.symlinkSync(path.join('..', '..', '.env'), path.join(app, '.env'));
    fs.symlinkSync(outside, path.join(repo, '.gitignore'));

    expect(await setEnv()).toMatch(SKIPPED);

    expect(fs.readFileSync(outside, 'utf8')).toBe('untouched\n');
    expect(fs.readFileSync(path.join(repo, '.env'), 'utf8')).toBe('A=1\n');
  });

  it('skips a link out of the repo and names the keys to add by hand', async () => {
    const outside = path.join(root, 'outside.txt');
    fs.writeFileSync(outside, 'untouched\n');
    fs.symlinkSync(outside, path.join(app, '.env'));

    const message = await setEnv();

    expect(message).toMatch(SKIPPED);
    expect(message).not.toContain('https://us.posthog.com');
    expect(fs.readFileSync(outside, 'utf8')).toBe('untouched\n');
  });
});
