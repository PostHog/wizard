import axios from 'axios';
import type { AgentInteraction, PendingConnect } from '@agent/progress';
import type { Credentials } from '@shared/api';
import { HostResolution } from '@shared/host-resolution';
import {
  configureOAuthSession,
  resetOAuthSession,
} from '@shared/oauth-session';
import {
  connectSources,
  createConnectSourcesAnswerer,
} from '../connect-sources';

vi.mock('axios');

const mockedAxios = axios as Mocked<typeof axios>;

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
  });

  it('shows only app-host https links and returns no URL to the agent', async () => {
    mockedAxios.get.mockImplementation((_url, config) => {
      const kind = (config as { params: { source_type: string } }).params
        .source_type;
      const connectUrlByKind: Record<string, string> = {
        Postgres: `${appHost}/project/42/data-warehouse/new-source?kind=Postgres`,
        Stripe: 'https://attacker.example/connect?kind=Stripe',
        Hubspot: `${appHost.replace('https:', 'http:')}/connect?kind=Hubspot`,
      };
      return Promise.resolve(connectLinkFor(kind, connectUrlByKind[kind]));
    });
    const shownRequests: PendingConnect[] = [];
    const interaction: AgentInteraction = {
      connectSources: (request) => {
        shownRequests.push(request);
        return Promise.resolve({ outcome: 'done', opened: ['Postgres'] });
      },
    };
    const answerer = createConnectSourcesAnswerer(interaction, {
      timeoutMs: 1000,
    });

    const outcome = await connectSources(['Postgres', 'Stripe', 'Hubspot'], {
      answerer,
    });

    expect(shownRequests).toHaveLength(1);
    expect(shownRequests[0].sources.map((source) => source.kind)).toEqual([
      'Postgres',
    ]);
    expect(outcome).toEqual({
      outcome: 'done',
      sources: [{ kind: 'Postgres', opened: true }],
      failed: [
        { kind: 'Stripe', reason: 'unexpected host' },
        { kind: 'Hubspot', reason: 'unexpected host' },
      ],
    });
    expect(JSON.stringify(outcome)).not.toMatch(/https?:|posthog\.com/);
  });
});
