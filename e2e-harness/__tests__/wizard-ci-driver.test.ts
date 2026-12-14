/**
 * Control-plane test: drive a REAL WizardStore through the full integration
 * screen sequence using only the WizardCiDriver — proving read_state is a
 * truthful projection of router-resolved state and that perform_action commits
 * cause the same transitions the interactive UI would.
 *
 * The agent/auth steps are simulated by committing through the same store the
 * runner mutates (the SDK is mocked in jest); every *human* decision goes
 * through the driver.
 */

import { McpOutcome, RunPhase } from '@shared/run-state';
import { OutroKind } from '@shared/outro';
import { HostResolution } from '@shared/host-resolution';
import { Integration } from '@shared/constants';
import { WizardReadiness } from '@shared/health-checks/readiness';
import { buildSession, FRAMEWORK_REGISTRY, Program } from '@programs';
import {
  createTuiStore,
  Overlay,
  PostHogIntegrationScreenId,
  ScreenId,
  SelfDrivingScreenId,
  tuiScreenIds,
  WarehouseSourceScreenId,
  type WizardStore,
} from '@tui';
import {
  CATALOG_HINTS_CHOICE_KEY,
  CATALOG_HINTS_KEY,
} from '@programs/warehouse-source';
import { WizardCiDriver, UnknownActionError } from '../wizard-ci-driver';
import {
  ACTION_REGISTRY,
  actionsForScreen,
  NO_ACTION_SCREENS,
} from '../action-registry';

async function freshStore(): Promise<WizardStore> {
  // Headless: a real store, no Ink render.
  const store = await createTuiStore(Program.PostHogIntegration);
  const session = buildSession({
    installDir: '/tmp/ci-driver-test',
    ci: true, // OAuth-bypass + ai-opt-in auto-consent semantics
  });
  session.integration = Integration.nextjs;
  session.frameworkConfig = FRAMEWORK_REGISTRY[Integration.nextjs];
  store.session = session;
  return store;
}

const cleanReadiness = {
  decision: WizardReadiness.Yes,
  health: {} as never,
  reasons: [] as string[],
};

describe('WizardCiDriver — warehouse intro', () => {
  it.each([
    ['confirm_setup', undefined],
    ['describe_tables', 'describe'],
  ])(
    '%s leaves the table descriptions answer at %s',
    async (action, answer) => {
      const store = await createTuiStore(Program.WarehouseSource);
      store.session = {
        ...buildSession({ installDir: '/tmp/ci-driver-test', ci: true }),
        detectionComplete: true,
        frameworkContext: {
          [CATALOG_HINTS_KEY]: { signals: [], offered: true },
        },
      };

      const driver = new WizardCiDriver(store);
      expect(driver.readState().currentScreen).toBe(
        WarehouseSourceScreenId.Intro,
      );
      driver.performAction(action);

      expect(driver.readState().currentScreen).not.toBe(
        WarehouseSourceScreenId.Intro,
      );
      expect(store.session.frameworkContext[CATALOG_HINTS_CHOICE_KEY]).toBe(
        answer,
      );
    },
  );
});

describe('WizardCiDriver — full integration flow', () => {
  it('lets a failed run exit or continue to MCP', async () => {
    const store = await freshStore();
    const driver = new WizardCiDriver(store);
    store.setCredentials({
      accessToken: 'phx_secret_should_not_leak',
      projectApiKey: 'phc_public',
      host: HostResolution.fromApiHost('https://us.posthog.com'),
      projectId: 42,
    });
    store.setOutroDismissed();
    store.showOutroError({ kind: OutroKind.Error, message: 'agent failed' });
    expect(driver.readState().currentScreen).toBe(ScreenId.MintFailure);
    driver.performAction('continue_setup');
    expect(driver.readState().currentScreen).toBe(ScreenId.Mcp);
    driver.performAction('set_mcp_outcome', { outcome: 'skipped' });
    expect(driver.readState().currentScreen).toBe(ScreenId.Exit);
  });

  it('walks intro → setup → run → outro → mcp → exit', async () => {
    const store = await freshStore();
    const driver = new WizardCiDriver(store);

    // 1. Intro
    expect(driver.readState().currentScreen).toBe(
      PostHogIntegrationScreenId.Intro,
    );
    expect(driver.listActions().map((a) => a.id)).toContain('confirm_setup');
    driver.performAction('confirm_setup');

    // 2. Health check — blocks until a readiness result lands (mirrors onInit
    // probe). Simulate a clean probe; router advances past it.
    expect(driver.readState().currentScreen).toBe(ScreenId.HealthCheck);
    store.setReadinessResult(cleanReadiness);

    // 3. Setup — Next.js asks for the router. The driver reads the question
    // off read_state and commits the answer via `choose`.
    const state = driver.readState();
    expect(state.currentScreen).toBe(ScreenId.Setup);
    expect(state.setupQuestions).toHaveLength(1);
    expect(state.setupQuestions[0].key).toBe('router');
    const appValue = state.setupQuestions[0].options[0].value;
    driver.performAction('choose', { key: 'router', value: appValue });

    // 4. Auth — no user action; the runner sets credentials headlessly using
    // the phx key. Simulate that commit.
    expect(driver.readState().currentScreen).toBe(ScreenId.Auth);
    store.setCredentials({
      accessToken: 'phx_secret_should_not_leak',
      projectApiKey: 'phc_public',
      host: HostResolution.fromApiHost('https://us.posthog.com'),
      projectId: 42,
    });

    // 5. ai-opt-in auto-completes (ci=true), so we land on Run. The agent runs
    // here; simulate it finishing.
    expect(driver.readState().currentScreen).toBe(ScreenId.Run);
    store.setRunPhase(RunPhase.Running);
    store.setRunPhase(RunPhase.Completed);

    // 6. Outro
    expect(driver.readState().currentScreen).toBe(ScreenId.Outro);
    driver.performAction('dismiss_outro');

    // 7. MCP
    expect(driver.readState().currentScreen).toBe(ScreenId.Mcp);
    const done = driver.performAction('set_mcp_outcome', {
      outcome: 'skipped',
    });
    expect(store.mcpOutcome).toBe(McpOutcome.Skipped);

    // 8. The exit screen ends the flow; the harness reads it as flowComplete.
    expect(done.currentScreen).toBe(ScreenId.Exit);
    expect(done.session.flowComplete).toBe(true);
  });

  it('read_state is a truthful projection and never leaks the access token', async () => {
    const store = await freshStore();
    const driver = new WizardCiDriver(store);
    store.setCredentials({
      accessToken: 'phx_secret_should_not_leak',
      projectApiKey: 'phc_public',
      host: HostResolution.fromApiHost('https://us.posthog.com'),
      projectId: 7,
    });
    const state = driver.readState();
    // currentScreen always equals what the router resolves.
    expect(state.currentScreen).toBe(store.currentScreen);
    expect(state.session.hasCredentials).toBe(true);
    expect(state.session.projectId).toBe(7);
    // No raw secret anywhere in the serialized snapshot.
    expect(JSON.stringify(state)).not.toContain('phx_secret_should_not_leak');
  });

  it('rejects actions that are not legal on the current screen', async () => {
    const store = await freshStore();
    const driver = new WizardCiDriver(store);
    expect(driver.readState().currentScreen).toBe(
      PostHogIntegrationScreenId.Intro,
    );
    expect(() => driver.performAction('dismiss_outro')).toThrow(
      UnknownActionError,
    );
  });
});

describe('WizardCiDriver — wizard_ask overlay', () => {
  it('answers a pending question through the driver, resolving the agent promise', async () => {
    const store = await freshStore();
    const driver = new WizardCiDriver(store);

    // The agent (via the ask bridge) opens a question and awaits the answers.
    const answersPromise = store.requestQuestion({
      id: 'q1',
      source: 'integration-nextjs',
      questions: [
        {
          id: 'router',
          prompt: 'Which router?',
          kind: 'single',
          options: [
            { label: 'App', value: 'app' },
            { label: 'Pages', value: 'pages' },
          ],
        },
      ],
    });

    const state = driver.readState();
    expect(state.currentScreen).toBe(Overlay.WizardAsk);
    expect(state.hasOverlay).toBe(true);
    expect(state.pendingQuestion?.questions[0].id).toBe('router');
    expect(driver.listActions().map((a) => a.id)).toContain('answer_question');

    // The driver commits the complete answer map directly — skipping the
    // per-question keystroke walk that lives in React-local state.
    driver.performAction('answer_question', { answers: { router: 'app' } });

    await expect(answersPromise).resolves.toEqual({ router: 'app' });
    // Overlay popped; back to the underlying screen.
    expect(driver.readState().currentScreen).not.toBe(Overlay.WizardAsk);
  });
});

describe('WizardCiDriver — connect-sources overlay', () => {
  const connectRequest = {
    id: 'c1',
    sources: [
      {
        kind: 'Stripe',
        authMethod: 'oauth' as const,
        connectUrl:
          'https://us.posthog.com/project/1/data-warehouse/new-source?kind=Stripe',
      },
    ],
    indexUrl: 'https://us.posthog.com/project/1/data-warehouse/new-source',
  };

  it('finishes the screen through the driver, resolving the agent promise', async () => {
    const store = await freshStore();
    const driver = new WizardCiDriver(store);
    const connectPromise = store.requestConnect(connectRequest);

    const state = driver.readState();
    expect(state.currentScreen).toBe(Overlay.ConnectSources);
    expect(state.pendingConnect?.sources[0].kind).toBe('Stripe');

    driver.performAction('finish_connect', { opened: ['Stripe'] });

    await expect(connectPromise).resolves.toEqual({
      outcome: 'done',
      opened: ['Stripe'],
    });
    expect(driver.readState().currentScreen).not.toBe(Overlay.ConnectSources);
    expect(driver.readState().pendingConnect).toBeNull();
  });

  it('skips the screen through the driver with nothing opened', async () => {
    const store = await freshStore();
    const driver = new WizardCiDriver(store);
    const connectPromise = store.requestConnect(connectRequest);

    driver.performAction('skip_connect', {});

    await expect(connectPromise).resolves.toEqual({
      outcome: 'skipped',
      opened: [],
    });
    expect(driver.readState().currentScreen).not.toBe(Overlay.ConnectSources);
  });
});

describe('WizardCiDriver — self-driving integration check', () => {
  async function selfDrivingStore(): Promise<WizardStore> {
    const store = await createTuiStore(Program.SelfDriving);
    store.session = buildSession({ installDir: '/tmp/ci-driver-sd', ci: true });
    return store;
  }

  it('exposes the integration check and commits set_integrate', async () => {
    const store = await selfDrivingStore();
    const driver = new WizardCiDriver(store);

    // Intro → integration-check.
    store.completeSetup();
    const state = driver.readState();
    expect(state.currentScreen).toBe(SelfDrivingScreenId.IntegrationCheck);
    expect(state.session.integrate).toBeNull();
    expect(state.actions.map((a) => a.id)).toContain('set_integrate');

    // Answer "no, set it up first" → integrate=true, advances off the screen.
    const next = driver.performAction('set_integrate', { integrate: true });
    expect(next.session.integrate).toBe(true);
    expect(next.currentScreen).not.toBe(SelfDrivingScreenId.IntegrationCheck);
  });

  it('skips the integration check when --integrate pre-resolved it', async () => {
    const store = await selfDrivingStore();
    store.launch(buildSession({ installDir: '/tmp/ci-driver-sd' }), {
      integrate: true,
    });
    const driver = new WizardCiDriver(store);

    store.completeSetup();
    expect(driver.readState().currentScreen).not.toBe(
      SelfDrivingScreenId.IntegrationCheck,
    );
  });
});

describe('WizardCiDriver — source-maps flow', () => {
  it('goes from login to the run with no picker of its own', async () => {
    const store = await createTuiStore(Program.ErrorTrackingUploadSourceMaps);
    store.session = buildSession({ installDir: '/tmp/ci-driver-sm', ci: true });
    const driver = new WizardCiDriver(store);

    // Intro → auth → run: the shared project picker shows only when a run offers several projects.
    store.completeSetup();
    store.setCredentials({
      accessToken: 'phx_x',
      projectApiKey: 'phc_x',
      host: HostResolution.fromApiHost('https://us.posthog.com'),
      projectId: 1,
    });
    expect(driver.readState().currentScreen).toBe(ScreenId.Run);
  });
});

describe('WizardCiDriver — task-notice overlay', () => {
  const notice = {
    title: 'Connect your data sources',
    body: ['We detected some warehouse sources.'],
    items: ['Postgres', 'Stripe'],
    confirmLabel: 'Continue [Enter]',
    cancelLabel: 'Skip [Esc]',
    prompt: 'Connect these during setup?',
  };

  it('projects the notice into read_state and keeps the step', async () => {
    const store = await freshStore();
    const driver = new WizardCiDriver(store);

    const kept = store.showTaskNotice(notice);

    const state = driver.readState();
    expect(state.currentScreen).toBe(Overlay.TaskNotice);
    expect(state.taskNotice).toEqual({
      title: 'Connect your data sources',
      items: ['Postgres', 'Stripe'],
      prompt: 'Connect these during setup?',
    });
    expect(driver.listActions().map((a) => a.id)).toContain('resolve_notice');

    driver.performAction('resolve_notice', { keep: true });

    await expect(kept).resolves.toBe(true);
    expect(driver.readState().taskNotice).toBeNull();
    expect(driver.readState().currentScreen).not.toBe(Overlay.TaskNotice);
  });

  it('skips the step when keep is false', async () => {
    const store = await freshStore();
    const driver = new WizardCiDriver(store);
    const kept = store.showTaskNotice(notice);
    driver.performAction('resolve_notice', { keep: false });
    await expect(kept).resolves.toBe(false);
  });

  it('defaults to keeping the step when keep is omitted', async () => {
    const store = await freshStore();
    const driver = new WizardCiDriver(store);
    const kept = store.showTaskNotice(notice);
    driver.performAction('resolve_notice');
    await expect(kept).resolves.toBe(true);
  });

  it('projects an empty items list when the notice has none', async () => {
    const store = await freshStore();
    const driver = new WizardCiDriver(store);
    void store.showTaskNotice({ ...notice, items: undefined });
    expect(driver.readState().taskNotice?.items).toEqual([]);
  });
});

describe('WizardCiDriver — self-driving GitHub gate', () => {
  it('ends the self-driving run before the agent when GitHub is declined', async () => {
    const store = await createTuiStore(Program.SelfDriving);
    actionsForScreen(SelfDrivingScreenId.Github)
      .find((a) => a.id === 'decline_github')
      ?.apply(store, {});
    expect(store.githubDeclined).toBe(true);
    expect(store.session.outroData?.kind).toBe(OutroKind.Cancel);
  });
});

describe('action registry exhaustiveness', () => {
  it('every screen and overlay is either actionable or explicitly no-action', async () => {
    const uncovered = (await tuiScreenIds()).filter(
      (s) => !(s in ACTION_REGISTRY) && !NO_ACTION_SCREENS.has(s),
    );
    expect(uncovered).toEqual([]);
  });
});
