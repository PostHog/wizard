import { createSubagentPosthogTool } from '../subagent-posthog';

vi.mock('@earendil-works/pi-coding-agent', () => ({
  defineTool: <T>(tool: T) => tool,
}));
vi.mock('@utils/debug');

const mcp = vi.hoisted(() => ({
  connect: vi.fn(() => Promise.resolve()),
  callTool: vi.fn(),
  headers: [] as unknown[],
}));
vi.mock('@modelcontextprotocol/sdk/client/index.js', () => ({
  Client: class {
    connect = mcp.connect;
    callTool = mcp.callTool;
    close = () => Promise.resolve();
  },
}));
vi.mock('@modelcontextprotocol/sdk/client/streamableHttp.js', () => ({
  StreamableHTTPClientTransport: class {
    constructor(_url: URL, opts: { requestInit: { headers: unknown } }) {
      mcp.headers.push(opts.requestInit.headers);
    }
  },
}));

const HINTS = 'external-data-sources-catalog-hints-create';

function tool() {
  return createSubagentPosthogTool({
    mcpUrl: 'http://localhost:8788/mcp',
    userAgent: 'wizard/test program:warehouse-source',
    accessToken: () => Promise.resolve('token-1'),
    allowed: [HINTS],
  }) as unknown as {
    execute(
      id: string,
      args: { tool: string; input: unknown },
      signal?: AbortSignal,
    ): Promise<{ content: { text: string }[] }>;
  };
}

describe('call_posthog_tool', () => {
  beforeEach(() => {
    mcp.connect.mockClear();
    mcp.callTool.mockReset();
    mcp.headers.length = 0;
  });

  it('sends one granted tool call through exec with the current token', async () => {
    mcp.callTool.mockResolvedValue({
      content: [{ type: 'text', text: '{"saved": 2}' }],
    });
    const input = { id: 'src-1', descriptions: [{ table_name: 'orders' }] };

    const result = await tool().execute('t1', { tool: HINTS, input });

    expect(mcp.callTool.mock.lastCall?.[0]).toEqual({
      name: 'exec',
      arguments: { command: `call --json ${HINTS} ${JSON.stringify(input)}` },
    });
    expect(mcp.headers).toEqual([
      {
        Authorization: 'Bearer token-1',
        'User-Agent': 'wizard/test program:warehouse-source',
      },
    ]);
    expect(result.content[0].text).toBe('{"saved": 2}');
  });

  it.each([
    ['a tool the program did not grant', 'feature-flag-delete'],
    ['a second command after a granted name', `${HINTS} {} ; call x`],
  ])('refuses %s before it connects', async (_name, name) => {
    await expect(
      tool().execute('t1', { tool: name, input: {} }),
    ).rejects.toThrow(/is not available/);
    expect(mcp.connect).not.toHaveBeenCalled();
  });

  it('sends nothing when the run is cancelled during the handshake', async () => {
    const cancel = new AbortController();
    mcp.connect.mockImplementationOnce(() => {
      cancel.abort();
      return Promise.resolve();
    });

    await expect(
      tool().execute('t1', { tool: HINTS, input: {} }, cancel.signal),
    ).rejects.toThrow();
    expect(mcp.callTool).not.toHaveBeenCalled();
  });

  it('turns an error result into a failed call', async () => {
    mcp.callTool.mockResolvedValue({
      isError: true,
      content: [{ type: 'text', text: 'descriptions[0]: unknown table' }],
    });

    await expect(
      tool().execute('t1', { tool: HINTS, input: {} }),
    ).rejects.toThrow('descriptions[0]: unknown table');
  });
});
