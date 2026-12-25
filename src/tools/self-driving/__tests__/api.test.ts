import axios, { AxiosError, AxiosHeaders } from 'axios';
import type { Credentials } from '@shared/api';
import { HostResolution } from '@shared/host-resolution';
import { resetOAuthSession } from '@shared/oauth-session';
import { analytics } from '@utils/analytics';
import { applyQuickSetup, fetchQuickSetupPlan } from '../api';

const credentials: Credentials = {
  accessToken: 'pha_test',
  projectApiKey: 'phc_unused',
  projectId: 42,
  host: HostResolution.fromApiHost('https://eu.posthog.com'),
};

const url =
  'https://eu.posthog.com/api/projects/42/signals/onboarding/quick_setup/';

const refusal = (status: number, detail: string): AxiosError =>
  new AxiosError('refused', 'ERR_BAD_REQUEST', undefined, undefined, {
    status,
    statusText: '',
    data: { detail },
    headers: {},
    config: { headers: new AxiosHeaders() },
  });

describe('quick setup api', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetOAuthSession();
    vi.spyOn(analytics, 'captureException').mockImplementation(() => undefined);
  });

  it('reads the plan with the self-driving User-Agent', async () => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue({
      data: {
        completed: false,
        github_repository: 'connected',
        ai_data_processing_approved: true,
        billing_pause_detail: null,
        sources: [],
        scouts: [],
        suggestions: [],
        automatic_implementation_default: false,
      },
    });

    const plan = await fetchQuickSetupPlan(credentials);

    expect(plan.completed).toBe(false);
    const [calledUrl, config] = get.mock.calls[0];
    expect(calledUrl).toBe(url);
    expect(config?.headers).toMatchObject({
      Authorization: 'Bearer pha_test',
      'User-Agent': expect.stringContaining('program: self-driving'),
    });
  });

  it('posts the answers as the body', async () => {
    const post = vi.spyOn(axios, 'post').mockResolvedValue({
      data: {
        completed_at: '2026-12-21T00:00:00Z',
        jobs: {},
        first_report: { status: 'pending' },
      },
    });
    const body = { automatic_implementation: true, suggestion_ids: ['s-1'] };

    const state = await applyQuickSetup(credentials, body);

    expect(post).toHaveBeenCalledWith(url, body, expect.anything());
    expect(state.first_report?.status).toBe('pending');
  });

  it.each([400, 403])('surfaces the %i refusal detail', async (status) => {
    vi.spyOn(axios, 'post').mockRejectedValue(
      refusal(status, 'Connect GitHub before turning on Self-driving.'),
    );

    await expect(
      applyQuickSetup(credentials, { automatic_implementation: false }),
    ).rejects.toThrow('Connect GitHub before turning on Self-driving.');
  });
});
