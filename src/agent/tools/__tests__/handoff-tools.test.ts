// The registered publish_handoff tool must hand the report to the host.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentProgress } from '@agent/progress';
import { createWizardPiTools } from '@agent/runner/harness/pi/tools';
import {
  PUBLISH_HANDOFF_DESCRIPTION,
  PUBLISH_HANDOFF_TOOL_NAME,
  TASK_REPORTING_NOTE,
  publishHandoff,
} from '../handoff';
import { syncHandoffNotebook } from '../handoff-notebook';

vi.mock('../handoff', async (original) => {
  const actual = await original<typeof import('../handoff')>();
  return { ...actual, publishHandoff: vi.fn(actual.publishHandoff) };
});
vi.mock('../handoff-notebook', () => ({ syncHandoffNotebook: vi.fn() }));

const REPORT = '# Setup report\n\nAll done.';

describe('registered publish_handoff tool', () => {
  let workingDirectory: string;
  let events: AgentProgress[];
  let ambientOutputPath: string | undefined;

  beforeEach(() => {
    workingDirectory = mkdtempSync(join(tmpdir(), 'wizard-handoff-tools-'));
    events = [];
    ambientOutputPath = process.env.POSTHOG_HANDOFF_OUTPUT_PATH;
    delete process.env.POSTHOG_HANDOFF_OUTPUT_PATH;
    vi.mocked(syncHandoffNotebook).mockReset().mockResolvedValue({
      outcome: 'skipped',
      reason: 'no_login',
      description: 'not logged in to PostHog',
    });
  });

  afterEach(() => {
    rmSync(workingDirectory, { recursive: true, force: true });
    if (ambientOutputPath === undefined) {
      delete process.env.POSTHOG_HANDOFF_OUTPUT_PATH;
    } else {
      process.env.POSTHOG_HANDOFF_OUTPUT_PATH = ambientOutputPath;
    }
  });

  const handoffs = () =>
    events.flatMap((event) => (event.kind === 'handoff' ? [event.text] : []));

  const piPublishTool = (
    options: {
      taskAgent?: boolean;
      programId?: string;
      handoffNotebook?: boolean;
    } = {},
  ) => {
    const tools = createWizardPiTools({
      workingDirectory,
      skillsBaseUrl: 'http://localhost:0',
      emit: (event) => events.push(event),
      ...options,
    });
    const tool = tools.find((t) => t.name === PUBLISH_HANDOFF_TOOL_NAME);
    if (!tool) throw new Error('publish_handoff not registered');
    return tool;
  };

  it('the Pi tool reports the handoff to the host', async () => {
    const tool = piPublishTool();

    const result = (await (
      tool.execute as (id: string, args: unknown) => Promise<unknown>
    )('call-1', { content: REPORT })) as { content: [{ text: string }] };

    expect(result.content[0].text).toContain('Handoff published');
    expect(result.content[0].text).not.toContain(TASK_REPORTING_NOTE);
    expect(handoffs()).toEqual([REPORT]);
  });

  // The harness hands this tool to every task of an orchestrated run, and only
  // the reporting step should call it. The description says so; this holds the
  // reminder the others get when they call it anyway.
  it('tells a Pi task agent that complete_task still has to run', async () => {
    const tool = piPublishTool({ taskAgent: true });

    const result = (await (
      tool.execute as (id: string, args: unknown) => Promise<unknown>
    )('call-1', { content: REPORT })) as { content: [{ text: string }] };

    expect(result.content[0].text).toContain(TASK_REPORTING_NOTE);
    expect(result.content[0].text.endsWith(TASK_REPORTING_NOTE)).toBe(true);
  });

  it('a task agent is told its next action is one complete_task call, not a closing message', async () => {
    const result = await publishHandoff(REPORT, undefined, { taskAgent: true });

    expect(result.ok).toBe(true);
    expect(TASK_REPORTING_NOTE).toMatch(
      /next action must be exactly one complete_task tool call/,
    );
    expect(TASK_REPORTING_NOTE).toMatch(/Do not send a closing message/);
    expect(result.message.endsWith(TASK_REPORTING_NOTE)).toBe(true);
  });

  it('passes the program id and its notebook setting to publishHandoff', async () => {
    const program = { programId: 'metrics', handoffNotebook: true };
    const piTool = piPublishTool(program);
    vi.mocked(publishHandoff).mockClear();

    await (piTool.execute as (id: string, args: unknown) => Promise<unknown>)(
      'call-1',
      { content: REPORT },
    );

    expect(vi.mocked(publishHandoff).mock.calls.map((c) => c[2])).toEqual([
      expect.objectContaining(program),
    ]);
    expect(syncHandoffNotebook).toHaveBeenCalledTimes(1);
    expect(syncHandoffNotebook).toHaveBeenLastCalledWith(REPORT, 'metrics');
  });

  it('the notebook gets the report with credentials masked', async () => {
    const piTool = piPublishTool({
      programId: 'metrics',
      handoffNotebook: true,
    });

    await (piTool.execute as (id: string, args: unknown) => Promise<unknown>)(
      'call-1',
      { content: `${REPORT}\n\nDB_PASSWORD=hunter2hunter2` },
    );

    const [sent] = vi.mocked(syncHandoffNotebook).mock.calls[0];
    expect(sent).toContain('[redacted]');
    expect(sent).not.toContain('hunter2hunter2');
    expect(handoffs()[0]).toContain('hunter2hunter2');
  });

  it('a program that does not mirror makes no notebook', async () => {
    const piTool = piPublishTool({ programId: 'audit' });

    await (piTool.execute as (id: string, args: unknown) => Promise<unknown>)(
      'call-1',
      { content: REPORT },
    );

    expect(syncHandoffNotebook).not.toHaveBeenCalled();
  });

  it('describes publishing as the run report, not a task outcome', () => {
    expect(PUBLISH_HANDOFF_DESCRIPTION).toContain('complete_task');
  });
});
