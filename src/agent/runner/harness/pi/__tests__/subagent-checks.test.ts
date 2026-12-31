/** The audit checks a subagent resolves, on pi's real agent loop, the real ledger tools and the audits' own subagent prompt. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scan, type ScanMatch } from '@posthog/warlock';
import {
  createAgentSession,
  createBashToolDefinition,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { InMemoryCredentialStore } from '@earendil-works/pi-ai';
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux';
import { readLedger, writeLedgerAtomic } from '@agent/tools/tools';
import type { AuditStatus } from '@shared/audit-ledger';
import { createSecurityExtension, MAX_TOOL_CALLS } from '../security';
import { wizardPiSettings } from '../settings';
import { createDispatchAgentTool } from '../subagent';
import { createCheckAssigner } from '../subagent-checks';
import { createWizardPiTools } from '../tools';

vi.mock('@utils/debug');
vi.mock('@utils/analytics', () => ({
  analytics: { wizardCapture: vi.fn(), capture: vi.fn() },
}));

const AUDIT_SUBAGENT_PROMPT = readFileSync(
  join(__dirname, '../../../../../programs/audit/subagents/checks.md'),
  'utf8',
);

type Reply = ReturnType<typeof fauxAssistantMessage>;

const resolve = (...updates: [id: string, status: AuditStatus][]) =>
  fauxToolCall('audit_resolve_checks', {
    updates: updates.map(([id, status]) => ({ id, status, details: id })),
  });
const calls = (...toolCalls: ReturnType<typeof fauxToolCall>[]) =>
  fauxAssistantMessage(toolCalls, { stopReason: 'toolUse' });

async function setup(reply: (turn: number, transcript: string) => Reply) {
  const cwd = mkdtempSync(join(tmpdir(), 'pi-subagent-checks-'));
  const ledgerPath = join(cwd, '.posthog-audit-checks.json');
  writeLedgerAtomic(
    ledgerPath,
    ['a', 'b', 'c', 'done'].map((id) => ({
      id,
      area: 'Identification',
      label: id,
      status: id === 'done' ? 'pass' : 'pending',
    })),
  );
  writeFileSync(join(cwd, 'app.ts'), 'posthog.identify(user.id)');

  /** The transcript the scripted model saw on each turn. */
  const turns: string[] = [];
  /** Each child's system prompt. */
  const systemPrompts: string[] = [];
  /** What a test does when a child's turn has ended. */
  const hooks: { onChildEnd?: () => void } = {};
  /** The tools each child could call. */
  const childTools: string[][] = [];
  const faux = fauxProvider();
  faux.setResponses(
    Array.from({ length: 20 }, () => (context) => {
      turns.push(JSON.stringify(context.messages));
      return reply(turns.length - 1, turns[turns.length - 1]);
    }),
  );
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);

  const security = createSecurityExtension({ workingDirectory: cwd });
  const wizardTools = createWizardPiTools({
    workingDirectory: cwd,
    skillsBaseUrl: 'http://localhost:0',
  });
  const tool = createDispatchAgentTool({
    model: faux.getModel(),
    modelRuntime,
    cwd,
    agentDir: cwd,
    settingsManager: wizardPiSettings(SettingsManager),
    securityFactory: security.subagentFactory,
    securityState: security.state,
    bashTool: createBashToolDefinition(cwd),
    assignChecks: createCheckAssigner({
      prompt: AUDIT_SUBAGENT_PROMPT,
      cwd,
      tools: wizardTools,
    }),
    sdk: {
      createAgentSession: async (options) => {
        const created = await createAgentSession(options);
        childTools.push(created.session.getActiveToolNames().sort());
        systemPrompts.push(created.session.systemPrompt);
        created.session.subscribe((event) => {
          if (event.type === 'agent_end') hooks.onChildEnd?.();
        });
        return created;
      },
      DefaultResourceLoader,
      SessionManager,
    },
  });
  return {
    cwd,
    model: faux.getModel(),
    modelRuntime,
    tools: [...wizardTools, tool],
    securityState: security.state,
    hooks,
    ledgerPath,
    turns,
    systemPrompts,
    childTools,
    statuses: () =>
      Object.fromEntries(readLedger(ledgerPath).map((c) => [c.id, c.status])),
    dispatch: async (checks?: string[], signal?: AbortSignal) => {
      const result = await tool.execute(
        't1',
        { description: 'd', prompt: `Audit ${String(checks)}.`, checks },
        signal,
        undefined,
        undefined as never,
      );
      return (result.content[0] as { text: string }).text;
    },
  };
}

const pending = { a: 'pending', b: 'pending', c: 'pending', done: 'pass' };

it('gives the child the audit subagent prompt and the checks it owns', async () => {
  const { dispatch, systemPrompts } = await setup(() =>
    calls(resolve(['a', 'pass'], ['b', 'pass'])),
  );

  await dispatch(['a', 'b']);

  expect(systemPrompts[0]).toContain('You are an audit subagent');
  expect(systemPrompts[0]).toContain('Your checks: a, b.');
});

// The parent copies nothing, so a result has to be saved by this call.
it("saves the child's report and ends its turn on that call", async () => {
  const { dispatch, statuses, turns } = await setup(() =>
    calls(resolve(['a', 'error'])),
  );

  expect(await dispatch(['a'])).toContain('a');

  expect(statuses()).toEqual({ ...pending, a: 'error' });
  // A second turn would mean the call did not end the child.
  expect(turns).toHaveLength(1);
});

// More turns would spend the run's shared tool calls and could overwrite the saved result.
it('ends the child when its last report shares a turn with another call', async () => {
  const { dispatch, statuses, turns } = await setup((turn) =>
    calls(
      resolve(['a', turn === 0 ? 'pass' : 'warning']),
      fauxToolCall('read', { path: 'app.ts' }),
    ),
  );

  await dispatch(['a']);

  expect(statuses().a).toBe('pass');
  expect(turns).toHaveLength(1);
});

// Finished work must survive a report that leaves some assigned checks out.
it('keeps a partial report and lets the child go on to the rest', async () => {
  const { dispatch, statuses, turns } = await setup((turn) =>
    calls(resolve(turn === 0 ? ['a', 'pass'] : ['b', 'warning'])),
  );

  await dispatch(['a', 'b']);

  expect(statuses()).toEqual({ ...pending, a: 'pass', b: 'warning' });
  expect(turns).toHaveLength(2);
  expect(turns[1]).toContain('Still pending: b');
});

// One stray id must not let a child write another child's result, nor half a call.
it('refuses a report that names a check outside the assignment, and writes none of it', async () => {
  let afterStray: unknown;
  const { dispatch, statuses } = await setup((turn) => {
    if (turn === 0) return calls(resolve(['a', 'pass'], ['b', 'pass']));
    afterStray = statuses();
    return calls(resolve(['a', 'warning']));
  });

  await dispatch(['a']);

  expect(afterStray).toEqual(pending);
  expect(statuses()).toEqual({ ...pending, a: 'warning' });
});

// `pending` is a valid ledger status, so a child could "report" without an outcome.
it('does not take a pending status for a report', async () => {
  const { dispatch } = await setup((turn) =>
    turn === 0
      ? calls(resolve(['a', 'pending']))
      : fauxAssistantMessage('Done.'),
  );

  await expect(dispatch(['a'])).rejects.toThrow(/\ba\b/);
});

// An unknown or finished check would otherwise look reported, or never be reportable.
it.each([
  ['is not in the checklist', 'ghost'],
  ['is already resolved', 'done'],
])('starts no child for a check that %s', async (_why, id) => {
  const { dispatch, turns } = await setup(() => fauxAssistantMessage('Hi.'));

  await expect(dispatch(['a', id])).rejects.toThrow(id);

  expect(turns).toHaveLength(0);
});

it('reminds a child that stopped without reporting, once, and takes its late report', async () => {
  const { dispatch, statuses, turns } = await setup((turn) =>
    turn === 0
      ? fauxAssistantMessage('Looks fine to me.')
      : calls(resolve(['a', 'pass'])),
  );

  await dispatch(['a']);

  expect(statuses().a).toBe('pass');
  expect(turns).toHaveLength(2);
});

it('names only the unresolved checks in the reminder', async () => {
  const { dispatch, turns } = await setup((turn) =>
    turn === 0
      ? calls(resolve(['a', 'pass']))
      : turn === 1
      ? fauxAssistantMessage('Done.')
      : calls(resolve(['b', 'pass'])),
  );

  await dispatch(['a', 'b']);

  expect(turns[2]).toContain('These checks are still pending: b.');
});

// The parent finishes the check itself, so it needs what the child already found.
it('hands over the findings of a child that never reported', async () => {
  const { dispatch } = await setup((turn) =>
    fauxAssistantMessage(turn === 0 ? 'identify runs in app.ts:1' : 'Done.'),
  );

  await expect(dispatch(['a'])).rejects.toThrow('identify runs in app.ts:1');
});

// Silence must not come back as a success.
it('fails with the unresolved checks when the reminder does not help', async () => {
  const { dispatch, statuses, turns } = await setup((turn) =>
    turn === 0
      ? calls(resolve(['a', 'pass']))
      : fauxAssistantMessage('All good.'),
  );

  await expect(dispatch(['a', 'b', 'c'])).rejects.toThrow(/: b, c\./);

  expect(statuses().a).toBe('pass');
  // Report, stop, reminder: a fourth turn would be a second reminder.
  expect(turns).toHaveLength(3);
});

// With no ledger nothing is `pending`, which must not read as everything resolved.
it('does not take a missing checklist for resolved checks', async () => {
  const { dispatch, ledgerPath } = await setup(() => {
    rmSync(ledgerPath, { force: true });
    return fauxAssistantMessage('Done.');
  });

  await expect(dispatch(['a'])).rejects.toThrow(/without resolving: a\./);
});

// Each of these stops the child for its own reason, so a reminder would retry a stopped run.
describe('a child stopped for another reason is not reminded', () => {
  it('returns a policy refusal', async () => {
    const { dispatch, turns } = await setup(() =>
      fauxAssistantMessage('[posthog:abort] Out of scope'),
    );

    expect(await dispatch(['a'])).toBe('[posthog:abort] Out of scope');
    expect(turns).toHaveLength(1);
  });

  it('reports a gateway failure as one', async () => {
    const { dispatch, turns } = await setup(() =>
      fauxAssistantMessage('', {
        stopReason: 'error',
        errorMessage: '400 bad request',
      }),
    );

    await expect(dispatch(['a'])).rejects.toThrow(
      'Subagent failed: 400 bad request',
    );
    expect(turns).toHaveLength(1);
  });

  // The cancel comes after the child's last message, so no gateway failure reports it.
  it('stops when the parent is cancelled as the child ends', async () => {
    const cancel = new AbortController();
    const { dispatch, hooks, turns } = await setup(() =>
      fauxAssistantMessage('Done.'),
    );
    hooks.onChildEnd = () => cancel.abort();

    await expect(dispatch(['a'], cancel.signal)).rejects.toThrow(/aborted/);
    expect(turns).toHaveLength(1);
  });

  // The gate would block the report a reminder asks for, and the parent's own.
  it('stops when the run has no tool calls left', async () => {
    const { dispatch, securityState, turns } = await setup(() => {
      securityState.toolCalls = MAX_TOOL_CALLS;
      return fauxAssistantMessage('Done.');
    });

    await expect(dispatch(['a'])).rejects.toThrow(/no tool calls left/);
    expect(turns).toHaveLength(1);
  });

  it('stops with a cancelled parent', async () => {
    const cancel = new AbortController();
    const { dispatch, turns } = await setup(() => {
      cancel.abort();
      return fauxAssistantMessage('Stopping.');
    });

    await expect(dispatch(['a'], cancel.signal)).rejects.toThrow(/abort/i);
    expect(turns).toHaveLength(1);
  });

  it('stops on a latched security violation', async () => {
    vi.mocked(scan).mockResolvedValueOnce({
      matched: true,
      matches: [
        {
          rule: 'prompt_injection_instruction_override',
          metadata: {
            description: 'injection',
            severity: 'critical',
            category: 'prompt_injection',
            action: 'block',
            scan_context: 'input',
          },
          matchedStrings: ['ignore'],
        } as ScanMatch,
      ],
    });
    const { dispatch, turns } = await setup((turn) =>
      turn === 0
        ? calls(fauxToolCall('read', { path: 'app.ts' }))
        : fauxAssistantMessage('Blocked.'),
    );

    await expect(dispatch(['a'])).rejects.toThrow(/security violation/);
    expect(turns).toHaveLength(2);
  });
});

// The results are saved, so telling the parent they failed would have it redo them.
it("succeeds when the report spends the run's last tool call", async () => {
  const { dispatch, securityState, statuses } = await setup(() => {
    securityState.toolCalls = MAX_TOOL_CALLS - 1;
    return calls(resolve(['a', 'pass']));
  });

  await expect(dispatch(['a'])).resolves.toContain('a');

  expect(statuses().a).toBe('pass');
});

// Each write puts the whole ledger back, so a stale read would drop a sibling's result.
it('keeps every result when siblings report at the same time', async () => {
  const { dispatch, statuses } = await setup((_turn, transcript) => {
    const id = /Audit (\w)\./.exec(transcript)?.[1] ?? '';
    return calls(resolve([id, 'suggestion']));
  });

  await Promise.all(['a', 'b', 'c'].map((id) => dispatch([id])));

  expect(statuses()).toEqual({
    a: 'suggestion',
    b: 'suggestion',
    c: 'suggestion',
    done: 'pass',
  });
});

it('gives a child the report tool only with checks, and nothing else that writes', async () => {
  const { dispatch, childTools } = await setup((turn) =>
    turn === 0 ? calls(resolve(['a', 'pass'])) : fauxAssistantMessage('Hi.'),
  );
  const readOnly = ['find', 'grep', 'ls', 'read'];

  await dispatch(['a']);
  await dispatch();

  expect(childTools).toEqual([['audit_resolve_checks', ...readOnly], readOnly]);
});

// Pi runs a batch of parallel tools at once, so the dispatch would read the ledger before the add lands.
it('dispatches a check added in the same turn', async () => {
  const { cwd, model, modelRuntime, tools, statuses, childTools } = await setup(
    (turn) => {
      if (turn === 0) {
        return calls(
          fauxToolCall('audit_add_checks', {
            checks: [{ id: 'new', area: 'A', label: 'New', status: 'pending' }],
          }),
          fauxToolCall('dispatch_agent', {
            description: 'd',
            prompt: 'p',
            checks: ['new'],
          }),
        );
      }
      return turn === 1
        ? calls(resolve(['new', 'pass']))
        : fauxAssistantMessage('Done.');
    },
  );
  const { session } = await createAgentSession({
    model,
    modelRuntime,
    cwd,
    sessionManager: SessionManager.inMemory(cwd),
    settingsManager: wizardPiSettings(SettingsManager),
    noTools: 'builtin',
    customTools: tools,
  });

  await session.prompt('Audit.');

  // A refused dispatch starts no child, and the parent could still resolve the check.
  expect(childTools).toHaveLength(1);
  expect(statuses().new).toBe('pass');
});

it('takes a subagent prompt only when it grants the tool that saves results', () => {
  expect(() =>
    createCheckAssigner({
      prompt: '---\nallowedTools: [Read]\n---\nYou audit.',
      cwd: tmpdir(),
      tools: [{ name: 'audit_resolve_checks' } as never],
    }),
  ).toThrow(/audit_resolve_checks/);
});
