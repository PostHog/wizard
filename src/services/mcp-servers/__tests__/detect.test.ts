import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  realpathSync,
} from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { findMcpServers, resolveMcpTarget } from '../detect';

vi.mock('@utils/analytics', () => ({
  analytics: { captureException: vi.fn() },
}));

let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'mcp-selection-')));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const GO_SERVER =
  'package main\nimport "github.com/modelcontextprotocol/go-sdk/mcp"\nfunc main() { mcp.NewServer(&mcp.Implementation{Name: "example"}, nil) }';

const RUST_SERVER =
  'use rmcp::{tool_handler, ServerHandler};\nstruct Notes;\n#[tool_handler]\nimpl ServerHandler for Notes {}';

function file(name: string, contents: string): string {
  const target = join(root, name);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, contents);
  return target;
}

describe('findMcpServers', () => {
  it.each([
    [
      'apps/tools/src/server.ts',
      "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'; const server = new McpServer({name: 'example'});",
    ],
    [
      'packages/tools/src/main.mts',
      "import { McpServer } from '@modelcontextprotocol/server'; const server = new McpServer({name: 'example'});",
    ],
    [
      'src/index.ts',
      "import { FastMCP } from 'fastmcp'; const server = new FastMCP<ExampleSession>({name: 'example'});",
    ],
    [
      'packages/docs/src/index.ts',
      "import { MCPServer } from '@mastra/mcp'; const server = new MCPServer({name: 'example'});",
    ],
    [
      'python/server.py',
      'from mcp.server.fastmcp import FastMCP\nmcp = FastMCP("example")',
    ],
    ['python/main.py', 'from fastmcp import FastMCP\nmcp = FastMCP("example")'],
    ['go/main.go', GO_SERVER],
    ['rust/src/main.rs', RUST_SERVER],
    [
      'ruby/server.rb',
      'require "mcp"\nserver = MCP::Server.new(name: "example")',
    ],
    [
      'python/v2.py',
      'from mcp.server.mcpserver import MCPServer\nmcp = MCPServer("example")',
    ],
    [
      'edge/server.ts',
      'const handlers = { "tools/call": callTool, "tools/list": listTools };',
    ],
    [
      'edge/router.ts',
      "if (method === 'tools/list') return list();\nif (method === 'tools/call') return call();",
    ],
    [
      'edge/router.py',
      'match method:\n    case "tools/list":\n        pass\n    case "tools/call":\n        pass',
    ],
    [
      'edge/router.rb',
      'case method\nwhen "tools/list" then list\nwhen "tools/call" then call\nend',
    ],
    [
      'src/app.module.ts',
      "import { McpModule } from '@rekog/mcp-nest';\n@Module({ imports: [McpModule.forRoot({ name: 'example' })] })\nexport class AppModule {}",
    ],
    [
      'src/async.module.ts',
      "import { McpModule } from '@rekog/mcp-nest';\n@Module({ imports: [McpModule.forRootAsync({ useFactory: () => ({ name: 'example' }) })] })\nexport class AsyncModule {}",
    ],
    [
      'src/agent.ts',
      "import { McpAgent } from 'agents/mcp';\nexport class ExampleMcp extends McpAgent {}",
    ],
    [
      'python/submod.py',
      'from fastmcp.server import FastMCP\nmcp = FastMCP("example")',
    ],
    ['python/top.py', 'from mcp import FastMCP\nmcp = FastMCP("example")'],
    ['python/legacy.py', 'import fastmcp\nmcp = fastmcp.FastMCP("example")'],
    [
      'python/single.py',
      'from fastmcp import FastMCP\ndef create_server():\n    return FastMCP("example")\n\ncreate_server().run()',
    ],
  ])('suggests a server at %s', async (name, source) => {
    file(name, source);
    const result = await findMcpServers(root);
    expect(result.candidates).toEqual([name]);
  });

  it('does not suggest clients, tests, dependencies or linked outside files', async () => {
    const source =
      "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'; new McpServer({});";
    file(
      'src/client.ts',
      "import { Client } from '@modelcontextprotocol/sdk/client/index.js'; new Client({});",
    );
    file('node_modules/example/server.ts', source);
    file('tests/server.ts', source);
    file('test/server.ts', source);
    file('src/__fixtures__/server.ts', source);
    file('integration-tests/server.ts', source);
    file('server-adapters/_test-utils/src/server.ts', source);
    file(
      'src/test_server.py',
      'from mcp.server import Server\nServer("example")',
    );
    file('src/server.test.ts', source);
    file('go/server_test.go', GO_SERVER);
    file('spec/server_spec.rb', 'MCP::Server.new(name: "example")');
    file('src/handler.rs', 'impl ServerHandler for Notes {}');
    file('server.py', '# just an ordinary script');
    file(
      'src/proxy.ts',
      "await post({ method: 'tools/list' });\nawait post({ method: 'tools/call', params });",
    );
    file(
      'backend/tools.py',
      'requests.post(url, json={"jsonrpc": "2.0", "method": "tools/list"})\nrequests.post(url, json={"method": "tools/call", "params": params})',
    );
    file(
      'src/documented-server.ts',
      `/**\n * ${source}\n */\nexport const helper = () => {};`,
    );
    file(
      'src/commented-server.py',
      '# from fastmcp import FastMCP\n# server = FastMCP("example")',
    );
    symlinkSync(
      join(root, 'node_modules/example/server.ts'),
      join(root, 'linked.ts'),
    );
    expect((await findMcpServers(root)).candidates).toEqual([]);
  });

  it('suggests application packages before examples and templates', async () => {
    const source =
      "import { McpServer } from '@modelcontextprotocol/server'; new McpServer({});";
    for (const name of [
      'examples/server.ts',
      'packages/tools/server.ts',
      'templates/server.ts',
    ])
      file(name, source);
    expect((await findMcpServers(root)).candidates).toEqual([
      'packages/tools/server.ts',
      'examples/server.ts',
      'templates/server.ts',
    ]);
  });

  it('finds MCP packages and mcp-named entry files beyond a large unrelated source tree', async () => {
    for (let i = 0; i < 600; i++)
      file(`unrelated-${i}.ts`, 'export const page = {};');
    const dirEntry = 'packages/example-mcp/src/index.ts';
    const fileEntry = 'src/mcp.ts';
    const source =
      "import { McpServer } from '@modelcontextprotocol/server'; new McpServer({});";
    file(dirEntry, source);
    file(fileEntry, source);
    const candidates = (await findMcpServers(root)).candidates;
    expect(candidates).toContain(dirEntry);
    expect(candidates).toContain(fileEntry);
  });

  it('leaves an unrecognized custom server eligible for agent search', async () => {
    file('server.ts', 'startCustomDispatcher()');
    const result = await findMcpServers(root);
    expect(result.candidates).toEqual([]);
    expect(resolveMcpTarget(root, '.')).toEqual({ directory: root });
  });
});

describe('resolveMcpTarget', () => {
  it('runs a selected entry file from its package root, not its src directory', () => {
    file('package.json', '{}');
    file('packages/server/package.json', '{}');
    const entryPoint = file('packages/server/src/index.ts', 'startServer()');
    expect(resolveMcpTarget(root, entryPoint)).toEqual({
      directory: join(root, 'packages/server'),
      entryPoint,
    });
  });

  it('never resolves a file in the scanned directory above that directory', () => {
    file('package.json', '{}');
    const app = join(root, 'app');
    const entryPoint = file('app/tools/server.py', 'mcp.run()');
    expect(resolveMcpTarget(app, entryPoint)).toEqual({
      directory: join(app, 'tools'),
      entryPoint,
    });
  });

  it('accepts an explicit directory override', () => {
    mkdirSync(join(root, 'another-server'));
    expect(resolveMcpTarget(root, 'another-server')).toEqual({
      directory: join(root, 'another-server'),
    });
  });

  it.each([
    [
      'Go',
      'go.mod',
      'module example.com/server',
      'cmd/server/main.go',
      GO_SERVER,
    ],
    [
      'Rust',
      'Cargo.toml',
      '[package]\nname = "server"',
      'src/main.rs',
      RUST_SERVER,
    ],
  ])(
    'runs a selected %s entry file from its module root',
    (_language, marker, manifest, name, source) => {
      file(marker, manifest);
      const entryPoint = file(name, source);
      expect(resolveMcpTarget(root, entryPoint)).toEqual({
        directory: root,
        entryPoint,
      });
    },
  );

  it.each(['', 'missing', '.env', 'report.md'])(
    'rejects invalid or non-source input %j',
    (input) => {
      file('.env', 'EXAMPLE=value');
      file('report.md', 'example');
      expect(() => resolveMcpTarget(root, input)).toThrow();
    },
  );
});
