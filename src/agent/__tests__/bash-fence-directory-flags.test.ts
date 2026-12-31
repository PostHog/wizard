import fs from 'fs';
import os from 'os';
import path from 'path';
import { evaluateBashCommand } from '@agent/bash-fence';

describe('package manager directory flags', () => {
  let base: string;
  let root: string;
  const allowed = (command: string, projectRoot: string | undefined = root) =>
    evaluateBashCommand(command, { projectRoot }).allowed;

  beforeAll(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'fence-dir-'));
    root = path.join(base, 'project');
    fs.mkdirSync(path.join(root, 'mcp-server'), { recursive: true });
    fs.mkdirSync(path.join(base, 'outside'));
    fs.symlinkSync(path.join(base, 'outside'), path.join(root, 'link'));
  });
  afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

  it.each([
    'pnpm --dir mcp-server add @posthog/mcp',
    'pnpm --dir=mcp-server add @posthog/mcp',
    'pnpm -C mcp-server install',
    'pnpm -C mcp-server run build',
    'pnpm --dir ./mcp-server build',
    'pnpm --dir . install',
    'pnpm add posthog-node --dir mcp-server',
    'npm --prefix mcp-server install posthog-node',
    'npm install posthog-node --prefix mcp-server',
    'yarn --cwd mcp-server add posthog-node',
    'bun --cwd mcp-server add posthog-node',
    'yarn --cwd mcp-server lint --fix',
    'pnpm --dir not-created-yet install',
    'pnpm --dir mcp-server exec eslint src',
    'pnpm --dir mcp-server list @modelcontextprotocol/sdk',
    'npm --prefix mcp-server ls posthog-node',
    'pnpm --filter web --dir mcp-server add posthog-js',
    'pip install --target vendor requests',
    'python -m pip install --prefix=mcp-server requests',
    'pip install --pre requests',
    'npm install -D posthog-node --prefix mcp-server',
    'pnpm install --prefer-offline',
    'uv pip install -r requirements.txt',
    'pnpm update -L',
    "pnpm --filter './packages/*' build",
    'yarn add -W posthog-js',
    'npm ls --depth 0',
    'pnpm list --depth 0',
    'pnpm lint --fix',
    'pnpm run lint --fix',
    'pnpm tsc --noEmit',
    'yarn lint --fix',
    'yarn run lint --fix',
    'yarn eslint --fix .',
    'bun add -d posthog-node',
    'npm ls --all',
    'npm ci --omit=dev',
    'npm install --no-package-lock x',
    'npm i posthog-js --loglevel=error',
    'yarn add posthog-js --ignore-engines',
    'bun install --verbose',
    'npm exec eslint -- --fix .',
  ])('allows %s', (command) => {
    expect(allowed(command)).toBe(true);
  });

  it.each([
    'pnpm --dir .. add x',
    'pnpm --dir ../outside add x',
    'pnpm --dir mcp-server/../../outside add x',
    'pnpm --dir=../outside add x',
    'pnpm -C /tmp add x',
    'pnpm --dir link add x',
    'pnpm --dir link/nested add x',
    'pnpm --dir ~ add x',
    'pnpm --dir "../outside" add x',
    "pnpm --dir 'mcp-server' add x",
    'pnpm --dir m* add x',
    'pnpm --dir --filter add x',
    'pnpm install --dir',
    'pnpm add x --dir ../outside',
    'pnpm list --dir ../outside',
    'pnpm add x --dir=../outside',
    'npm install x --prefix /tmp',
    'npm --prefix ../outside install x',
    'yarn --cwd ../outside add x',
    'bun add x --cwd ../outside',
    "npm install '--prefix=/tmp/elsewhere'",
    'npm install --prefix\\=/tmp/elsewhere',
    "pnpm install '-C' '/tmp/elsewhere'",
    'pnpm install -\\C /tmp/elsewhere',
    'npm install --prefix "mcp-server"',
    'pip install --prefix /tmp/elsewhere x',
    'pip3 install --target=../outside x',
    'pip install -t/tmp/elsewhere x',
    'python -m pip install -t /tmp/elsewhere x',
    'uv pip install --root /tmp/elsewhere x',
    '.venv/bin/pip install --src link x',
    'pip install --targ /tmp/elsewhere x',
    'pip install -qt/tmp/elsewhere x',
    'python -m pip install --prefi ../outside x',
    'pip install --user x',
    'uv pip install --system x',
    'pip install --target ~/elsewhere x',
    'pip install {--target,/tmp/elsewhere} x',
    'npm install {--prefix=/tmp/elsewhere,x}',
    'npm install x -prefix=/tmp/elsewhere',
    'npm install x ---prefix=/tmp/elsewhere',
    'npm install x --pref /tmp/elsewhere',
    'npm install x --no-prefix=/tmp/elsewhere',
    'npm install x -C=/tmp/elsewhere',
    'npm install x -SC /tmp/elsewhere',
    'npm install x -CS',
    'npm install x exec --prefix=/tmp/elsewhere',
    'npm exec eslint --prefix=/tmp/elsewhere',
    'npm install --message=\v-- --prefix /tmp/elsewhere x',
    'npm install x -g=true',
    'npm install x ---global',
    'npm install x --no-no-global',
    'npm install x --glob',
    'npm install x -L global',
    'npm install x -L=global',
    'npm install x -SL global',
    'npm install x -location=global',
    'pip install --source /tmp/elsewhere x',
    'pip install --source-dir=/tmp/elsewhere x',
    'pip install --source-directory /tmp/elsewhere x',
    'uv pip install -p /usr/bin/python3 x',
    'uv pip install -qp=/usr/bin/python3 x',
    'npm install --g x',
    'npm install --gl x',
    'npm install --C /tmp/elsewhere x',
    'npm install --C=/tmp/elsewhere x',
    'npm install --L global x',
    'npm install --browser -- -g x',
    'npm install --browser -- --prefix /tmp/elsewhere x',
    'npm install --no-global false x',
    'npm install --local false x',
    'npm install --local=false x',
    'npm install --lo false x',
    'npm install --NO-NO-global x',
    'yarn exec eslint --cwd ../outside',
    'bun exec eslint --cwd ../outside',
    'uv pip install -t=/tmp/elsewhere x',
    'npm install --prefix=\v/tmp/elsewhere x',
    'npm install --prefix \u00a0/tmp/elsewhere x',
    'npm install x --global=false',
    'npm install x --no-global',
    'npm install --location=project x',
    'npm install x --local',
    'npm --filter publish --filter --tag ls',
    'npm install --gsd x',
    'npm exec eslint --yes=--package=x',
    'npm install x --yes=-g',
    'npm -w e* ls',
    'pnpm --filter e* ls',
    'npm install x --userconfig ./npmrc',
    'pnpm --filter -- add x',
    'yarn --filter web add x',
    'yarn --prod install exec echo x',
    'yarn --pattern global list',
    'pnpm --depth echo install x',
    'yarn lint --into ../outside',
    'yarn lint --cwd ../outside -- x',
    'yarn workspace web lint --cwd ../outside',
    'yarn check --cwd ../outside',
    'npm run lint --fix',
  ])('denies %s', (command) => {
    expect(allowed(command)).toBe(false);
  });

  it('keeps the subcommand limits inside a project directory', () => {
    expect(allowed('pnpm --dir mcp-server publish')).toBe(false);
    expect(allowed('pnpm --dir mcp-server exec curl')).toBe(false);
    expect(allowed('pnpm --dir mcp-server run deploy')).toBe(false);
  });

  it('denies every directory flag with no project root', () => {
    expect(evaluateBashCommand('pnpm --dir mcp-server add x', {}).allowed).toBe(
      false,
    );
  });

  it('leaves tool arguments alone', () => {
    expect(allowed('pnpm exec prettier --cwd ../other src')).toBe(true);
    expect(allowed('pnpm run build -- --dir ../dist')).toBe(true);
  });

  it('still allows a command with no directory flag and no project root', () => {
    expect(evaluateBashCommand('pnpm add x', {}).allowed).toBe(true);
  });
});
