/**
 * The `E2E_RESULT_JSON` payload: what a run records about its asks, notices,
 * tasks and detected sources — and, above all, what it must never record.
 *
 * The security rail is the reason this file exists. The workbench injects known
 * credential values into a run and scans the payload for them; if one ever
 * appears, a CI artifact is leaking secrets. The rail is structural here — the
 * recorder is never handed an answers map — so these tests pin the structure.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { OutroKind } from '@shared/outro';
import { RunPhase } from '@shared/run-state';
import type { AskQuestion } from '@agent/types';
import type { WizardSession } from '@programs/types';
import { DETECTED_WAREHOUSE_SOURCES_KEY } from '@programs/warehouse-source';
import { Overlay } from '@tui';
import { TASK_OUTCOMES_KEY } from '@programs';
import {
  E2eRunRecorder,
  abortReasonFrom,
  buildE2eResult,
  createE2eResultWriter,
  detectedSourcesFrom,
  readReportFile,
  taskOutcomesFrom,
} from '../e2e-result';
import { DEFAULT_E2E_PROFILE, decideE2eAction } from '../e2e-profile';
import type { CiState } from '../wizard-ci-driver';

const SECRET = 'sk_live_do_not_leak_9f2b';

const question = (id: string, prompt: string): AskQuestion => ({
  id,
  prompt,
  kind: 'text',
});

function observed(over: {
  pendingQuestion?: WizardSession['pendingQuestion'];
  taskNotice?: WizardSession['taskNotice'];
  pendingConnect?: WizardSession['pendingConnect'];
}) {
  return {
    pendingQuestion: over.pendingQuestion ?? null,
    taskNotice: over.taskNotice ?? null,
    pendingConnect: over.pendingConnect ?? null,
  };
}

const ask = (id: string, questions: AskQuestion[]) => ({
  id,
  source: 'data-warehouse-source-setup',
  questions,
  askedAt: '2026-08-27T10:00:00.000Z',
});

const notice = (title: string, items: string[] = []) => ({
  title,
  body: ['copy'],
  items,
  confirmLabel: 'Continue',
  cancelLabel: 'Skip',
  prompt: 'Connect these during setup?',
});

describe('E2eRunRecorder — ask batches', () => {
  it('records a batch once, however many commits it survives', () => {
    const recorder = new E2eRunRecorder();
    const session = observed({
      pendingQuestion: ask('a1', [question('h', 'Host')]),
    });
    recorder.observe(session);
    recorder.observe(session);
    recorder.observe(session);
    expect(recorder.asks).toHaveLength(1);
  });

  it('captures the contract fields for the batch', () => {
    const recorder = new E2eRunRecorder();
    recorder.observe(
      observed({
        pendingQuestion: ask('a1', [
          question('host', 'Postgres host'),
          question('port', 'Port'),
        ]),
      }),
    );
    expect(recorder.asks[0]).toEqual({
      id: 'a1',
      source: 'data-warehouse-source-setup',
      subject: null,
      questionCount: 2,
      questionIds: ['host', 'port'],
      prompts: ['Postgres host', 'Port'],
      answeredIds: [],
      sentinelIds: [],
      refusedIds: [],
      at: '2026-08-27T10:00:00.000Z',
    });
  });

  it('records a second batch after the first closes', () => {
    const recorder = new E2eRunRecorder();
    recorder.observe(
      observed({ pendingQuestion: ask('a1', [question('h', 'Host')]) }),
    );
    recorder.observe(observed({}));
    recorder.observe(
      observed({ pendingQuestion: ask('a2', [question('p', 'Port')]) }),
    );
    expect(recorder.asks.map((a) => a.id)).toEqual(['a1', 'a2']);
  });

  it('records back-to-back batches with no null commit between them', () => {
    const recorder = new E2eRunRecorder();
    recorder.observe(
      observed({ pendingQuestion: ask('a1', [question('h', 'Host')]) }),
    );
    recorder.observe(
      observed({ pendingQuestion: ask('a2', [question('p', 'Port')]) }),
    );
    expect(recorder.asks.map((a) => a.id)).toEqual(['a1', 'a2']);
  });

  it('fills in the answered/sentinel split from the decision report', () => {
    const recorder = new E2eRunRecorder();
    recorder.observe(
      observed({
        pendingQuestion: ask('a1', [
          question('host', 'Host'),
          question('password', 'Password'),
        ]),
      }),
    );
    recorder.applyReport({
      kind: 'ask',
      id: 'a1',
      answeredIds: ['host'],
      sentinelIds: ['password'],
      refusedIds: [],
    });
    expect(recorder.asks[0].answeredIds).toEqual(['host']);
    expect(recorder.asks[0].sentinelIds).toEqual(['password']);
    expect(recorder.unansweredAsks).toBe(1);
  });

  it('ignores a report for a batch it never saw', () => {
    const recorder = new E2eRunRecorder();
    recorder.applyReport({
      kind: 'ask',
      id: 'ghost',
      answeredIds: [],
      sentinelIds: ['x'],
      refusedIds: [],
    });
    expect(recorder.asks).toEqual([]);
    expect(recorder.unansweredAsks).toBe(0);
  });

  it('sums sentinel fallbacks across every batch', () => {
    const recorder = new E2eRunRecorder();
    for (const id of ['a1', 'a2']) {
      recorder.observe(
        observed({ pendingQuestion: ask(id, [question('p', 'P')]) }),
      );
      recorder.observe(observed({}));
      recorder.applyReport({
        kind: 'ask',
        id,
        answeredIds: [],
        sentinelIds: ['p'],
        refusedIds: [],
      });
    }
    expect(recorder.unansweredAsks).toBe(2);
  });

  it('records a refusal, and counts it as unanswered', () => {
    const recorder = new E2eRunRecorder();
    recorder.observe(
      observed({
        pendingQuestion: ask('a1', [
          question('host', 'Host'),
          question('password', 'Password'),
        ]),
      }),
    );
    recorder.applyReport({
      kind: 'ask',
      id: 'a1',
      answeredIds: ['host'],
      sentinelIds: [],
      refusedIds: ['password'],
    });
    expect(recorder.asks[0].refusedIds).toEqual(['password']);
    expect(recorder.refusedAsks).toBe(1);
    expect(recorder.unansweredAsks).toBe(1);
  });
});

describe('E2eRunRecorder — task notices', () => {
  it('records a notice once and takes its decision from the report', () => {
    const recorder = new E2eRunRecorder(() => '2026-08-27T11:00:00.000Z');
    const session = observed({
      taskNotice: notice('Connect your data sources', ['Postgres']),
    });
    recorder.observe(session);
    recorder.observe(session);
    recorder.applyReport({
      kind: 'notice',
      title: 'Connect your data sources',
      decision: 'keep',
    });
    expect(recorder.notices).toEqual([
      {
        title: 'Connect your data sources',
        items: ['Postgres'],
        decision: 'keep',
        at: '2026-08-27T11:00:00.000Z',
      },
    ]);
  });

  it('records a declined notice', () => {
    const recorder = new E2eRunRecorder();
    recorder.observe(observed({ taskNotice: notice('Optional step') }));
    recorder.applyReport({
      kind: 'notice',
      title: 'Optional step',
      decision: 'decline',
    });
    expect(recorder.notices[0].decision).toBe('decline');
  });

  it('leaves the decision null when nothing resolved the notice', () => {
    const recorder = new E2eRunRecorder();
    recorder.observe(observed({ taskNotice: notice('Optional step') }));
    expect(recorder.notices[0].decision).toBeNull();
  });

  it('fills the newest unresolved notice when a title repeats', () => {
    const recorder = new E2eRunRecorder();
    recorder.observe(observed({ taskNotice: notice('Optional step') }));
    recorder.applyReport({
      kind: 'notice',
      title: 'Optional step',
      decision: 'keep',
    });
    recorder.observe(observed({}));
    recorder.observe(observed({ taskNotice: notice('Optional step') }));
    recorder.applyReport({
      kind: 'notice',
      title: 'Optional step',
      decision: 'decline',
    });
    expect(recorder.notices.map((n) => n.decision)).toEqual([
      'keep',
      'decline',
    ]);
  });
});

describe('E2eRunRecorder — connect screens', () => {
  it('records the kinds and the profile decision, never a link', () => {
    const recorder = new E2eRunRecorder(() => '2026-08-27T12:00:00.000Z');
    const session = observed({
      pendingConnect: {
        id: 'connect-1',
        indexUrl: 'https://us.posthog.com/project/1/data-warehouse',
        sources: [
          {
            kind: 'Stripe',
            authMethod: 'oauth',
            connectUrl:
              'https://us.posthog.com/project/1/data-warehouse/connect/Stripe',
          },
        ],
      },
    });
    recorder.observe(session);
    recorder.observe(session);
    const decision = decideE2eAction(
      {
        currentScreen: Overlay.ConnectSources,
        pendingConnect: session.pendingConnect,
      } as unknown as CiState,
      DEFAULT_E2E_PROFILE,
    );
    if (decision.report) recorder.applyReport(decision.report);
    expect(recorder.connects).toEqual([
      {
        id: 'connect-1',
        kinds: ['Stripe'],
        decision: 'done',
        opened: ['Stripe'],
        at: '2026-08-27T12:00:00.000Z',
      },
    ]);
    expect(JSON.stringify(recorder.connects)).not.toMatch(/https?:/);
  });
});

describe('abortReasonFrom', () => {
  it('is null for a run that did not abort', () => {
    expect(abortReasonFrom({ outroData: null })).toBeNull();
  });

  it('is null for a successful outro', () => {
    expect(
      abortReasonFrom({
        outroData: { kind: OutroKind.Success, message: 'Done!' },
      }),
    ).toBeNull();
  });

  it('reads the error outro the abort path left behind', () => {
    expect(
      abortReasonFrom({
        outroData: {
          kind: OutroKind.Error,
          message: 'No data source detected',
        },
      }),
    ).toBe('No data source detected');
  });

  it('falls back to the body when the error outro has no headline', () => {
    expect(
      abortReasonFrom({ outroData: { kind: OutroKind.Error, body: 'boom' } }),
    ).toBe('boom');
  });
});

describe('detectedSourcesFrom', () => {
  it('is empty when detection wrote nothing', () => {
    expect(detectedSourcesFrom({ frameworkContext: {} })).toEqual([]);
  });

  it('reads the framework-context key detection writes', () => {
    const source = {
      kind: 'Postgres',
      label: 'PostgreSQL',
      mode: 'in-cli',
      matchedSignal: 'pg in package.json',
    };
    expect(
      detectedSourcesFrom({
        frameworkContext: { [DETECTED_WAREHOUSE_SOURCES_KEY]: [source] },
      }),
    ).toEqual([source]);
  });

  it('ignores a non-array value rather than throwing', () => {
    expect(
      detectedSourcesFrom({
        frameworkContext: { [DETECTED_WAREHOUSE_SOURCES_KEY]: 'nope' },
      }),
    ).toEqual([]);
  });
});

describe('readReportFile', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-report-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('is null when the program declares no report file', () => {
    expect(readReportFile(dir, undefined)).toBeNull();
  });

  it('reports a missing file without its text', () => {
    const result = readReportFile(dir, 'posthog-warehouse-report.md');
    expect(result).toEqual({
      path: path.join(dir, 'posthog-warehouse-report.md'),
      exists: false,
    });
  });

  it('reads the text when the agent wrote the report', () => {
    fs.writeFileSync(
      path.join(dir, 'posthog-warehouse-report.md'),
      '# Report\n',
    );
    expect(readReportFile(dir, 'posthog-warehouse-report.md')).toEqual({
      path: path.join(dir, 'posthog-warehouse-report.md'),
      exists: true,
      text: '# Report\n',
    });
  });

  // The app directory is a checkout the run does not control, so the file at
  // the report path is attacker-controlled input. A symlink must never be
  // dereferenced into the payload.
  it('refuses a report path that is a symlink to a host file', () => {
    const outside = path.join(os.tmpdir(), `e2e-outside-${process.pid}.txt`);
    fs.writeFileSync(outside, 'AWS_SECRET_ACCESS_KEY=leak\n');
    fs.symlinkSync(outside, path.join(dir, 'posthog-warehouse-report.md'));
    const result = readReportFile(dir, 'posthog-warehouse-report.md');
    expect(result).toEqual({
      path: path.join(dir, 'posthog-warehouse-report.md'),
      exists: false,
      rejected: 'not-a-regular-file',
    });
    expect(JSON.stringify(result)).not.toContain('leak');
    fs.rmSync(outside, { force: true });
  });

  it('refuses a symlink that points back inside the app dir', () => {
    fs.writeFileSync(path.join(dir, 'real.md'), '# Real\n');
    fs.symlinkSync(
      path.join(dir, 'real.md'),
      path.join(dir, 'posthog-warehouse-report.md'),
    );
    expect(readReportFile(dir, 'posthog-warehouse-report.md')?.rejected).toBe(
      'not-a-regular-file',
    );
  });

  it('refuses a report reached through a symlinked parent directory', () => {
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-outside-'));
    fs.writeFileSync(path.join(outsideDir, 'report.md'), 'host secrets\n');
    fs.symlinkSync(outsideDir, path.join(dir, 'reports'));
    const result = readReportFile(dir, 'reports/report.md');
    expect(result?.exists).toBe(false);
    expect(result?.rejected).toBe('outside-app-dir');
    fs.rmSync(outsideDir, { recursive: true, force: true });
  });

  it('refuses a report name that escapes the app dir', () => {
    expect(readReportFile(dir, '../../etc/passwd')?.rejected).toBe(
      'outside-app-dir',
    );
  });

  it('refuses a directory standing in for the report', () => {
    fs.mkdirSync(path.join(dir, 'posthog-warehouse-report.md'));
    expect(readReportFile(dir, 'posthog-warehouse-report.md')?.rejected).toBe(
      'not-a-regular-file',
    );
  });
});

describe('buildE2eResult', () => {
  const base = {
    runPhase: RunPhase.Completed,
    hasPosthogDep: true,
    newDeps: ['posthog-node'],
    envFile: '/app/.env',
    screenPath: ['warehouse-intro', 'run'],
    flowComplete: true,
  };

  function build(recorder = new E2eRunRecorder()) {
    return buildE2eResult({
      base,
      recorder,
      session: {
        frameworkContext: {
          [DETECTED_WAREHOUSE_SOURCES_KEY]: [
            {
              kind: 'Postgres',
              label: 'PostgreSQL',
              mode: 'in-cli',
              matchedSignal: 'found DATABASE_URL',
            },
          ],
          [TASK_OUTCOMES_KEY]: [
            { type: 'ai-observability', status: 'not needed', optional: true },
          ],
        },
        outroData: null,
      },
      tasks: [
        { label: 'Connect your data sources', status: 'completed', done: true },
      ] as never,
      reportFile: { path: '/app/posthog-warehouse-report.md', exists: false },
    });
  }

  it('carries every key the contract names', () => {
    expect(Object.keys(build()).sort()).toEqual(
      [
        'abort',
        'asks',
        'connects',
        'detectedSources',
        'envFile',
        'hasPosthogDep',
        'newDeps',
        'notices',
        'refusedAsks',
        'reportFile',
        'runPhase',
        'screenPath',
        'flowComplete',
        'taskOutcomes',
        'tasks',
        'unansweredAsks',
      ].sort(),
    );
  });

  it('passes the pre-existing keys through unchanged', () => {
    expect(build()).toMatchObject(base);
  });

  it('replaces an outro result only when the end of the flow is written', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-result-'));
    const file = path.join(directory, 'result.json');
    let flowComplete = false;
    const write = createE2eResultWriter(file, () => ({
      ...build(),
      flowComplete,
    }));
    const written = () => JSON.parse(fs.readFileSync(file, 'utf8'));

    try {
      write();
      expect(written()).toMatchObject({ flowComplete: false });
      flowComplete = true;
      write();
      expect(written()).toMatchObject({ flowComplete: false });
      write(true);
      expect(written()).toMatchObject({ flowComplete: true });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('projects tasks down to label and status', () => {
    expect(build().tasks).toEqual([
      { label: 'Connect your data sources', status: 'completed' },
    ]);
  });

  it("reports the queue's terminal outcomes by type", () => {
    expect(build().taskOutcomes).toEqual([
      { type: 'ai-observability', status: 'not needed', optional: true },
    ]);
  });

  it('distinguishes never-recorded from an orchestrator run with no tasks', () => {
    // Linear runs (or a run that died pre-drain) never set the key → null,
    // and the payload drops the field; an orchestrator run that drained an
    // empty queue records [] — graders must not conflate the two.
    expect(taskOutcomesFrom({ frameworkContext: {} })).toBeNull();
    expect(
      taskOutcomesFrom({ frameworkContext: { [TASK_OUTCOMES_KEY]: [] } }),
    ).toEqual([]);
  });

  it('reports the sources detection found', () => {
    expect(build().detectedSources).toEqual([
      {
        kind: 'Postgres',
        label: 'PostgreSQL',
        mode: 'in-cli',
        matchedSignal: 'found DATABASE_URL',
      },
    ]);
  });

  it('totals the sentinel fallbacks', () => {
    const recorder = new E2eRunRecorder();
    recorder.observe(
      observed({ pendingQuestion: ask('a1', [question('p', 'P')]) }),
    );
    recorder.applyReport({
      kind: 'ask',
      id: 'a1',
      answeredIds: [],
      sentinelIds: ['p'],
      refusedIds: [],
    });
    expect(build(recorder).unansweredAsks).toBe(1);
  });
});

describe('security rail — no answer value reaches the payload', () => {
  /**
   * Drive the real decision path with a profile that answers a credential
   * question with a known secret, record it the way the host does, and scan
   * the whole payload. Nothing about the answer may survive.
   */
  function runOneAsk() {
    const pending = ask('a1', [
      {
        id: 'stripe_api_key',
        prompt: 'Stripe API key',
        kind: 'text',
        sensitive: true,
      },
      { id: 'prefix', prompt: 'Table prefix', kind: 'text' },
    ]);
    const recorder = new E2eRunRecorder();
    recorder.observe(observed({ pendingQuestion: pending }));

    const decision = decideE2eAction(
      {
        currentScreen: Overlay.WizardAsk,
        pendingQuestion: pending,
        taskNotice: null,
        setupQuestions: [],
      } as unknown as CiState,
      {
        ...DEFAULT_E2E_PROFILE,
        askAnswers: [{ match: 'stripe', value: SECRET }],
      },
    );
    if (decision.report) recorder.applyReport(decision.report);
    return { decision, recorder };
  }

  it('does answer the question with the secret — the rail is not "never answer"', () => {
    const { decision } = runOneAsk();
    expect(
      (decision.action?.params?.answers as Record<string, string>)
        .stripe_api_key,
    ).toBe(SECRET);
  });

  it('keeps the secret out of the serialized result', () => {
    const { recorder } = runOneAsk();
    const payload = JSON.stringify(
      buildE2eResult({
        base: {
          runPhase: RunPhase.Completed,
          hasPosthogDep: false,
          newDeps: [],
          envFile: null,
          screenPath: [],
          flowComplete: true,
        },
        recorder,
        session: { frameworkContext: {}, outroData: null },
        tasks: [],
        reportFile: null,
      }),
    );
    expect(payload).not.toContain(SECRET);
  });

  it('keeps the prompt text, so the workbench can still tell what was asked', () => {
    const { recorder } = runOneAsk();
    expect(recorder.asks[0].prompts).toEqual([
      'Stripe API key',
      'Table prefix',
    ]);
    expect(recorder.asks[0].answeredIds).toEqual(['stripe_api_key']);
    expect(recorder.asks[0].sentinelIds).toEqual(['prefix']);
  });

  it('records ids only — an ask record has no field that could hold a value', () => {
    const { recorder } = runOneAsk();
    expect(Object.keys(recorder.asks[0]).sort()).toEqual([
      'answeredIds',
      'at',
      'id',
      'prompts',
      'questionCount',
      'questionIds',
      'refusedIds',
      'sentinelIds',
      'source',
      'subject',
    ]);
  });
});
