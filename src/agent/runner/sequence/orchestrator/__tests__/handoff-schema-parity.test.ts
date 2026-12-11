/**
 * `complete_task` exists twice — a zod shape for the MCP/anthropic path and a
 * typebox mirror for pi — and the orchestrator runs on pi. When the two drifted,
 * `reportSection` was reachable only on the path nobody runs, so every task
 * asked for a report section it could not submit.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, it, expect } from 'vitest';
import { QueueStore } from '../queue';
import {
  COMPLETE_TASK_DESCRIPTION,
  HANDOFF_FIELDS,
  HANDOFF_SHAPE_KEYS,
  type OrchestratorToolsContext,
} from '../queue-tools';
import {
  createPiOrchestratorTools,
  PI_HANDOFF_PARAM_KEYS,
} from '../../../harness/pi/orchestrator-tools';

describe('complete_task handoff schema', () => {
  // `HANDOFF_FIELDS` is the anchor: tsc already ties it to `TaskHandoff`, so
  // tying both schemas to it means a field the interface declares can't end up
  // described but unsendable.
  it.each([
    ['zod', HANDOFF_SHAPE_KEYS],
    ['pi', PI_HANDOFF_PARAM_KEYS],
  ])('offers every described field on the %s schema', (_name, keys) => {
    expect([...keys].sort()).toEqual(Object.keys(HANDOFF_FIELDS).sort());
  });
});

describe('complete_task description', () => {
  const piCompleteTask = () => {
    const ctx = { validTypes: [] } as unknown as OrchestratorToolsContext;
    const tool = createPiOrchestratorTools(ctx).find(
      (t) => (t as unknown as { name: string }).name === 'complete_task',
    );
    return tool as unknown as { description: string };
  };

  it('shares one tool description with the MCP server', () => {
    expect(piCompleteTask().description).toBe(COMPLETE_TASK_DESCRIPTION);
  });
});

describe('complete_task on pi', () => {
  type Result = { content: { text: string }[]; terminate?: boolean };
  const run = (ctx: OrchestratorToolsContext, args: unknown) => {
    const tool = createPiOrchestratorTools(ctx).find(
      (t) => (t as unknown as { name: string }).name === 'complete_task',
    ) as unknown as { execute: (id: string, args: unknown) => Promise<Result> };
    return tool.execute('call-1', args);
  };
  const args = {
    status: 'done',
    handoff: { goals: 'g', did: 'd', forNextAgent: 'n' },
  };

  it('ends the turn once the task is reported', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'complete-task-'));
    try {
      const store = new QueueStore(dir, 'run-1');
      const task = store.enqueue({ type: 'install' });
      store.start(task.id);
      const result = await run(
        { store, validTypes: ['install'], currentTaskId: task.id },
        args,
      );
      expect(result.terminate).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps the turn open when the report is refused', async () => {
    const result = await run(
      { validTypes: [] } as unknown as OrchestratorToolsContext,
      args,
    );
    expect(result.content[0].text).toMatch(/^Error:/);
    expect(result.terminate).toBeUndefined();
  });
});
