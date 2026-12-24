import { createDispatchAgentTool, type SubagentContext } from '../subagent';

vi.mock('@earendil-works/pi-coding-agent', () => ({
  defineTool: <T>(tool: T) => tool,
}));
vi.mock('@utils/debug');

const say = (text: string) => ({
  type: 'message_end',
  message: { role: 'assistant', content: [{ type: 'text', text }] },
});

// A child session that replies with `replies`, one message_end each.
function dispatch(
  replies: string[],
  signal?: AbortSignal,
  whileRunning?: () => void,
) {
  let listener: (e: unknown) => void = () => undefined;
  const child = {
    subscribe: (fn: (e: unknown) => void) => {
      listener = fn;
      return () => undefined;
    },
    prompt: vi.fn(() => {
      for (const reply of replies) listener(say(reply));
      whileRunning?.();
      return Promise.resolve();
    }),
    abort: vi.fn(() => Promise.resolve()),
  };
  const settingsManager = { parent: true };
  const given: { loader?: unknown; session?: unknown } = {};
  const tool = createDispatchAgentTool({
    settingsManager,
    sdk: {
      createAgentSession: (options: { settingsManager: unknown }) => {
        given.session = options.settingsManager;
        return Promise.resolve({ session: child });
      },
      DefaultResourceLoader: class {
        constructor(options: { settingsManager: unknown }) {
          given.loader = options.settingsManager;
        }
        reload = () => Promise.resolve();
      },
      SessionManager: { inMemory: () => ({}) },
    },
  } as unknown as SubagentContext) as unknown as {
    execute(
      id: string,
      args: object,
      signal?: AbortSignal,
    ): Promise<{ content: { text: string }[] }>;
  };
  return {
    child,
    settingsManager,
    given,
    run: tool.execute('t1', { description: 'd', prompt: 'p' }, signal),
  };
}

// Only an audit's subagent resolves checks, so no other program's agent may see the parameter.
it('offers no checks to a program that defines no subagent for them', () => {
  const tool = createDispatchAgentTool({} as SubagentContext);

  expect(JSON.stringify([tool.parameters, tool.description])).not.toMatch(
    /checks/,
  );
});

// The parent's settings read no pi settings file, whose packages pi would install with its own npmCommand.
it("hands the child the parent's pi settings", async () => {
  const { settingsManager, given, run } = dispatch(['Here are my findings.']);

  await run;

  expect(given.loader).toBe(settingsManager);
  expect(given.session).toBe(settingsManager);
});

it('returns a refusal from a non-final subagent turn and ends the child', async () => {
  const { child, run } = dispatch([
    '[posthog:abort] Request is out of scope\nNothing else to add.',
    'Here are my findings.',
  ]);

  const result = await run;

  expect(result.content[0].text).toBe(
    '[posthog:abort] Request is out of scope',
  );
  expect(child.abort).toHaveBeenCalledTimes(1);
});

it('ends the child when the parent is cancelled', async () => {
  const cancel = new AbortController();
  const { child, run } = dispatch(['Findings.'], cancel.signal, () =>
    cancel.abort(),
  );

  await run;

  expect(child.abort).toHaveBeenCalledTimes(1);
});

it('gives the child the tools its program grants and names them to the parent', async () => {
  const bash = { name: 'bash' };
  const grant = {
    name: 'call_posthog_tool',
    promptSnippet: 'call_posthog_tool(tool, input)',
  };
  const createAgentSession = vi.fn(() =>
    Promise.resolve({
      session: {
        subscribe: () => () => undefined,
        prompt: () => Promise.resolve(),
        abort: () => Promise.resolve(),
      },
    }),
  );
  let systemPrompt = '';
  const tool = createDispatchAgentTool({
    bashTool: bash,
    extraTools: [grant],
    sdk: {
      createAgentSession,
      DefaultResourceLoader: class {
        constructor(opts: { systemPrompt: string }) {
          systemPrompt = opts.systemPrompt;
        }
        reload = () => Promise.resolve();
      },
      SessionManager: { inMemory: () => ({}) },
    },
  } as unknown as SubagentContext) as unknown as {
    description: string;
    execute(id: string, args: object): Promise<unknown>;
  };

  await tool.execute('t1', { description: 'd', prompt: 'p' });

  expect(createAgentSession).toHaveBeenCalledWith(
    expect.objectContaining({
      tools: expect.arrayContaining(['read', 'call_posthog_tool']),
      customTools: [bash, grant],
    }),
  );
  expect(tool.description).toContain('call_posthog_tool(tool, input)');
  expect(systemPrompt).toContain('call_posthog_tool(tool, input)');
});
