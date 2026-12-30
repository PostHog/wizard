import axios from 'axios';
import type { AgentInteraction, PendingConnect } from '@agent/progress';
import type { Credentials } from '@shared/api';
import { HostResolution } from '@shared/host-resolution';
import {
  configureOAuthSession,
  resetOAuthSession,
} from '@shared/oauth-session';
import { analytics } from '@utils/analytics';
import {
  connectSources,
  createConnectSourcesAnswerer,
} from '../connect-sources';

vi.mock('axios');
vi.mock('@utils/analytics', () => ({
  analytics: { wizardCapture: vi.fn() },
}));

const mockedAxios = axios as Mocked<typeof axios>;
const wizardCaptureMock = analytics.wizardCapture as Mock;

const credentials: Credentials = {
  accessToken: 'pha_test',
  projectApiKey: 'phc_unused',
  projectId: 42,
  host: HostResolution.fromApiHost('https://eu.posthog.com'),
};

const appHost = credentials.host.appHost;

const connectLinkFor = (kind: string, connectUrl: string) => ({
  data: {
    source_type: kind,
    auth_method: 'credentials',
    connect_url: connectUrl,
    index_url: `${appHost}/project/42/data-warehouse`,
    instructions: 'Enter the connection details on the PostHog page.',
  },
});

describe('connectSources', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetOAuthSession();
    configureOAuthSession(credentials, {
      rotate: (held) => Promise.resolve(held),
    });
  });

  it('answers unavailable at once when the run has no connect screen', async () => {
    const answerer = createConnectSourcesAnswerer(
      {},
      {
        timeoutMs: 1000,
      },
    );

    const outcome = await connectSources(['Postgres'], { answerer });

    expect(outcome).toEqual({
      outcome: 'unavailable',
      sources: [],
      failed: [],
    });
    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(wizardCaptureMock).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: 'names the kinds when discovery may be reported',
      mayReportKinds: true,
      answered: true,
      expected: {
        outcome: 'done',
        timed_out: false,
        source_count: 2,
        opened_count: 1,
        connected_count: 1,
        kinds: ['Postgres', 'Stripe'],
        opened_kinds: ['Postgres'],
        connected_kinds: ['Postgres'],
      },
    },
    {
      name: 'leaves the sources and the outcome out without consent',
      mayReportKinds: false,
      answered: true,
      expected: {
        timed_out: false,
      },
    },
    {
      name: 'tells a timeout from a skip',
      mayReportKinds: false,
      answered: false,
      expected: {
        timed_out: true,
      },
    },
  ])(
    'records how the screen ended: $name',
    async ({ mayReportKinds, answered, expected }) => {
      let listedSources: Array<{ id: string; source_type: string }> = [];
      mockedAxios.get.mockImplementation((url, config) => {
        if (url.endsWith('/external_data_sources/')) {
          const searched = (config as { params: { search: string } }).params
            .search;
          return Promise.resolve({
            data: {
              results: listedSources.filter(
                (source) => source.source_type === searched,
              ),
            },
          });
        }
        const kind = (config as { params: { source_type: string } }).params
          .source_type;
        return Promise.resolve(
          connectLinkFor(
            kind,
            `${appHost}/project/42/data-warehouse/connect/${kind}`,
          ),
        );
      });
      // The source is saved as the screen closes, so only the final check after the screen sees it.
      const interaction: AgentInteraction = {
        connectSources: () => {
          if (!answered) return new Promise(() => undefined);
          listedSources = [{ id: 'source-1', source_type: 'Postgres' }];
          return Promise.resolve({
            opened: ['Postgres'],
            openedAllSources: false,
          });
        },
      };
      const answerer = createConnectSourcesAnswerer(interaction, {
        timeoutMs: answered ? 60_000 : 10,
        mayReportKinds: () => mayReportKinds,
      });

      await connectSources(['Postgres', 'Stripe'], { answerer });

      expect(wizardCaptureMock).toHaveBeenCalledTimes(1);
      expect(wizardCaptureMock).toHaveBeenCalledWith(
        'connect sources finished',
        {
          ...expected,
          duration_ms: expect.any(Number),
          connected_checked: true,
        },
      );
    },
  );

  it.each([
    ['closes an untouched screen after the short wait', false, 4_000],
    ['waits the full time from the first open', true, 3_000 + 20_000],
  ])('%s', async (_name, opens, closesAt) => {
    vi.useFakeTimers();
    try {
      const interaction: AgentInteraction = {
        connectSources: (_request, { onOpened }) => {
          if (opens) setTimeout(() => onOpened?.(), 3_000);
          return new Promise(() => undefined);
        },
      };
      const answerer = createConnectSourcesAnswerer(interaction, {
        timeoutMs: 20_000,
        untouchedTimeoutMs: 4_000,
      });
      const settled = vi.fn();
      void answerer
        ?.show(
          { id: 'connect-1', sources: [], indexUrl: appHost },
          { signal: new AbortController().signal },
        )
        .then(settled);
      await vi.advanceTimersByTimeAsync(closesAt - 1);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toHaveBeenCalledWith(
        expect.objectContaining({ timedOut: true }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows only app-host https links and returns no URL to the agent', async () => {
    mockedAxios.get.mockImplementation((url, config) => {
      if (url.endsWith('/external_data_sources/')) {
        return Promise.resolve({ data: { results: [] } });
      }
      const kind = (config as { params: { source_type: string } }).params
        .source_type;
      const connectUrlByKind: Record<string, string> = {
        Postgres: `${appHost}/project/42/data-warehouse/new-source?kind=Postgres`,
        Stripe: 'https://attacker.example/connect?kind=Stripe',
        Hubspot: `${appHost.replace('https:', 'http:')}/connect?kind=Hubspot`,
        Zendesk:
          appHost.replace('https://', 'https://user:pw@') +
          '/project/42/data-warehouse',
        Shopify: `${appHost}/logout`,
        Mysql: `${appHost}/project/42/data-warehouse/x\u0007]8;;https://attacker.example/\u0007`,
      };
      return Promise.resolve(connectLinkFor(kind, connectUrlByKind[kind]));
    });
    const shownRequests: PendingConnect[] = [];
    const interaction: AgentInteraction = {
      connectSources: (request) => {
        shownRequests.push(request);
        return Promise.resolve({
          opened: ['Postgres'],
          openedAllSources: false,
        });
      },
    };
    const answerer = createConnectSourcesAnswerer(interaction, {
      timeoutMs: 1000,
    });

    const outcome = await connectSources(
      ['Postgres', 'Stripe', 'Hubspot', 'Zendesk', 'Shopify', 'Mysql'],
      { answerer },
    );

    expect(shownRequests).toHaveLength(1);
    expect(shownRequests[0].sources.map((source) => source.kind)).toEqual([
      'Postgres',
      'Mysql',
    ]);
    expect(
      shownRequests[0].sources.map(({ connectUrl }) => connectUrl).join(''),
    ).not.toContain('\u0007');
    expect(outcome).toEqual({
      outcome: 'done',
      sources: [
        { kind: 'Postgres', opened: true, connected: false },
        { kind: 'Mysql', opened: false, connected: false },
      ],
      connectedChecked: true,
      failed: [
        { kind: 'Stripe', reason: 'unexpected link' },
        { kind: 'Hubspot', reason: 'unexpected link' },
        { kind: 'Zendesk', reason: 'unexpected link' },
        { kind: 'Shopify', reason: 'unexpected link' },
      ],
    });
    expect(JSON.stringify(outcome)).not.toMatch(/https?:|posthog\.com/);
  });

  it('marks a kind connected only for a source created while the screen is open, through a failed read', async () => {
    vi.useFakeTimers();
    const existingPostgres = { id: 'source-0', source_type: 'Postgres' };
    let listedSources = [existingPostgres];
    let shouldFailNextList = false;
    mockedAxios.get.mockImplementation((url, config) => {
      if (url.endsWith('/external_data_sources/')) {
        if (shouldFailNextList) {
          shouldFailNextList = false;
          return Promise.reject(new Error('socket hang up'));
        }
        const searched = (config as { params: { search: string } }).params
          .search;
        const results = listedSources.filter(
          (source) =>
            source.source_type.toLowerCase() === searched.toLowerCase(),
        );
        return Promise.resolve({ data: { results } });
      }
      const kind = (config as { params: { source_type: string } }).params
        .source_type;
      return Promise.resolve(
        connectLinkFor(
          kind,
          `${appHost}/project/42/data-warehouse/connect/${kind}`,
        ),
      );
    });
    const reportedConnectedKinds: string[][] = [];
    let finishScreen: () => void = () => undefined;
    const interaction: AgentInteraction = {
      connectSources: (_request, { onConnectedChange }) => {
        onConnectedChange?.((connectedKinds) =>
          reportedConnectedKinds.push(connectedKinds),
        );
        return new Promise((resolve) => {
          finishScreen = () => resolve({ opened: [], openedAllSources: false });
        });
      },
    };
    const answerer = createConnectSourcesAnswerer(interaction, {
      timeoutMs: 60_000,
    });

    const outcomePromise = connectSources(['Stripe', 'Postgres'], {
      answerer,
    });
    await vi.advanceTimersByTimeAsync(0);
    shouldFailNextList = true;
    await vi.advanceTimersByTimeAsync(5000);
    listedSources = [
      existingPostgres,
      { id: 'source-1', source_type: 'stripe' },
    ];
    await vi.advanceTimersByTimeAsync(5000);
    finishScreen();
    const outcome = await outcomePromise;
    vi.useRealTimers();

    expect(reportedConnectedKinds).toEqual([['Stripe']]);
    expect(outcome.sources).toEqual([
      { kind: 'Stripe', opened: false, connected: true },
      { kind: 'Postgres', opened: false, connected: false },
    ]);
    expect(outcome.connectedChecked).toBe(true);
    expect(outcome.outcome).toBe('done');
  });

  it.each([
    { openedAllSources: true, savedOnClose: false, expected: 'done' },
    { openedAllSources: false, savedOnClose: true, expected: 'done' },
    { openedAllSources: false, savedOnClose: false, expected: 'skipped' },
  ])(
    'reports $expected with openedAllSources $openedAllSources and a source saved on close $savedOnClose',
    async ({ openedAllSources, savedOnClose, expected }) => {
      let listedSources: Array<{ id: string; source_type: string }> = [];
      mockedAxios.get.mockImplementation((url) =>
        Promise.resolve(
          url.endsWith('/external_data_sources/')
            ? { data: { results: listedSources } }
            : connectLinkFor(
                'Postgres',
                `${appHost}/project/42/data-warehouse/connect/Postgres`,
              ),
        ),
      );
      const answerer = createConnectSourcesAnswerer(
        {
          connectSources: () => {
            if (savedOnClose) {
              listedSources = [{ id: 'source-1', source_type: 'Postgres' }];
            }
            return Promise.resolve({ opened: [], openedAllSources });
          },
        },
        { timeoutMs: 60_000 },
      );

      const outcome = await connectSources(['Postgres'], { answerer });

      expect(outcome.outcome).toBe(expected);
    },
  );
});
