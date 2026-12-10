import {
  vi,
  it,
  expect,
  afterEach,
  beforeEach,
  describe,
  type MockInstance,
} from 'vitest';
import { render, cleanup } from 'ink-testing-library';
import { WizardStore } from '@tui/store';
import { ScreenId } from '@tui/screen-ids';
import { KeyboardHintsProvider } from '@tui/hooks/useKeyboardHints';
import { ScreenVisibleContext } from '@tui/hooks/useScreenVisible';
import { HogInstallScreen } from '@tui/screens/HogInstallScreen';
import {
  HOG_FOUND_CONTEXT_KEY,
  HOG_OFFER_CONTEXT_KEY,
  HogInstallMethod,
  HogOfferAnswer,
  hogMachine,
  type HogInstallOutcome,
  type HogInstallPlan,
  type InstalledHog,
} from '@shared/hog-install';
import { HostResolution } from '@shared/host-resolution';
import { OutroKind } from '@shared/outro';
import { RunPhase } from '@shared/run-state';
import { WizardReadiness } from '@shared/health-checks/readiness';
import { analytics } from '@utils/analytics';
import { buildSession, Program } from '@programs';
import { ScreenContainer } from '@tui/primitives/ScreenContainer';
import { createScreens, createServices } from '@tui/screen-registry';
import type { ProjectSelection } from '@programs/types';

vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));

const PLAN: HogInstallPlan = {
  method: HogInstallMethod.Homebrew,
  command: 'brew install posthog/tap/hog',
  executable: '/opt/homebrew/bin/brew',
  args: ['install', 'posthog/tap/hog'],
  env: {},
};

const HOG: InstalledHog = {
  path: '/opt/homebrew/bin/hog',
  binFolder: '/opt/homebrew/bin',
  command: { executable: '/opt/homebrew/bin/hog', prefixArgs: [], env: {} },
};

const DOWN = '\u001B[B';
const ENTER = '\r';

const delay = () => new Promise((resolve) => setTimeout(resolve, 30));

/** A store at the hog step of the integration flow, after a successful run. */
function storeAtHogInstall(ci = false): WizardStore {
  const store = new WizardStore();
  store.launch(buildSession({ installDir: '/app', ci }));
  store.completeSetup();
  store.setReadinessResult({
    decision: WizardReadiness.Yes,
    health: {} as never,
    reasons: [],
  });
  store.setCredentials({
    accessToken: 'token',
    projectApiKey: 'phc_example',
    host: HostResolution.fromApiHost('https://us.posthog.com'),
    projectId: 42,
  });
  store.setRunPhase(RunPhase.Running);
  store.setRunPhase(RunPhase.Completed);
  store.setOutroData({ kind: OutroKind.Success, message: 'Done' });
  store.setOutroDismissed();
  store.setMcpComplete();
  store.setEmailProviderOfferDone();
  return store;
}

function setup(
  plan: HogInstallPlan | null,
  result: HogInstallOutcome = { ok: true, output: '', hog: HOG },
) {
  const store = storeAtHogInstall();
  const installer = {
    check: vi
      .spyOn(hogMachine, 'check')
      .mockReturnValue(plan ? { hog: null, plan } : { hog: HOG, plan: null }),
    install: vi.spyOn(hogMachine, 'install').mockResolvedValue(result),
  };
  const app = render(
    <KeyboardHintsProvider>
      <ScreenVisibleContext.Provider value>
        <HogInstallScreen store={store} />
      </ScreenVisibleContext.Provider>
    </KeyboardHintsProvider>,
  );
  const press = async (...keys: string[]) => {
    await delay();
    vi.setSystemTime(Date.now() + 1000);
    for (const key of keys) {
      app.stdin.write(key);
      await delay();
    }
  };
  const frame = () => app.lastFrame()?.replace(/\s+/g, ' ') ?? '';
  return { store, installer, app, press, frame };
}

let capture: MockInstance<typeof analytics.wizardCapture>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  capture = vi
    .spyOn(analytics, 'wizardCapture')
    .mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the hog install offer', () => {
  it('shows the exact command, runs it on yes, and moves on at the next key', async () => {
    const { store, installer, press, frame } = setup(PLAN);

    expect(store.router.resolve(store)).toBe(ScreenId.HogInstall);
    expect(frame()).toContain('This runs: brew install posthog/tap/hog');

    await press(ENTER);

    expect(installer.install).toHaveBeenCalledWith(PLAN, '/app');
    expect(frame()).toContain('Installed hog.');
    expect(store.hogInstallDone).toBe(false);

    await press('x');

    expect(store.hogInstallDone).toBe(true);
    expect(store.router.resolve(store)).toBe(ScreenId.Exit);
    expect(capture).toHaveBeenCalledWith('hog install finished', {
      method: HogInstallMethod.Homebrew,
      success: true,
    });
    // The run reads the answer and the hog found, so it never offers or looks for hog again.
    expect(store.session.frameworkContext[HOG_OFFER_CONTEXT_KEY]).toBe(
      HogOfferAnswer.Installed,
    );
    expect(store.session.frameworkContext[HOG_FOUND_CONTEXT_KEY]).toEqual({
      path: HOG.path,
      shellCommand: 'hog',
    });
  });

  it('installs nothing on Not now', async () => {
    const { store, installer, press } = setup(PLAN);

    await press(DOWN, ENTER);

    expect(installer.install).not.toHaveBeenCalled();
    expect(store.hogInstallDone).toBe(true);
    expect(store.session.frameworkContext[HOG_OFFER_CONTEXT_KEY]).toBe(
      HogOfferAnswer.Declined,
    );
  });

  it('names the command to run by hand when the install fails', async () => {
    const { store, press, frame } = setup(PLAN, {
      ok: false,
      output: 'Error: permission denied',
      hog: null,
    });

    await press(ENTER);

    expect(frame()).toContain(
      'Could not install hog. To install it yourself, run: brew install posthog/tap/hog',
    );
    expect(frame()).toContain('Error: permission denied');
    expect(store.session.frameworkContext[HOG_OFFER_CONTEXT_KEY]).toBe(
      HogOfferAnswer.Failed,
    );
  });

  it('moves on without asking when hog is installed already, keeping the hog it found', async () => {
    const { store, frame } = setup(null);
    await delay();

    expect(store.hogInstallDone).toBe(true);
    expect(frame()).toBe('');
    expect(store.session.frameworkContext[HOG_FOUND_CONTEXT_KEY]).toEqual({
      path: HOG.path,
      shellCommand: 'hog',
    });
  });

  it('never shows in a CI run', () => {
    const store = storeAtHogInstall(true);

    expect(store.router.resolve(store)).not.toBe(ScreenId.HogInstall);
  });
});

describe('the hog install offer before a source maps upload', () => {
  /** A monorepo whose discovery finishes after the hog offer is answered. */
  const MONOREPO: ProjectSelection = {
    repoType: 'monorepo',
    workspaceTool: 'pnpm',
    isDiscoveryComplete: true,
    selectedProjectPath: '.',
    projects: [
      { path: '.', eligible: true, isMainApp: true },
      { path: 'apps/web', eligible: true, isMainApp: false },
    ],
  };

  it('runs one install when the project picker covers the screen mid-install', async () => {
    const store = new WizardStore(Program.ErrorTrackingUploadSourceMaps);
    store.session = buildSession({ installDir: '/app' });
    store.completeSetup();
    store.setCredentials({
      accessToken: 'token',
      projectApiKey: 'phc_example',
      host: HostResolution.fromApiHost('https://us.posthog.com'),
      projectId: 42,
    });
    vi.spyOn(hogMachine, 'check').mockReturnValue({ hog: null, plan: PLAN });
    const install = vi
      .spyOn(hogMachine, 'install')
      .mockReturnValue(new Promise(() => undefined));
    const app = render(
      <ScreenContainer
        store={store}
        screens={createScreens(store, createServices(store))}
      />,
    );
    const pressEnter = async () => {
      await delay();
      vi.setSystemTime(Date.now() + 1000);
      app.stdin.write(ENTER);
      await delay();
    };

    expect(store.router.resolve(store)).toBe(ScreenId.HogInstall);

    await pressEnter();
    store.showProjectPicker(MONOREPO);
    await delay();

    expect(store.router.resolve(store)).toBe(ScreenId.ProjectPicker);

    store.confirmProjectPick('.');
    await pressEnter();

    expect(store.router.resolve(store)).toBe(ScreenId.HogInstall);
    expect(install).toHaveBeenCalledTimes(1);
    expect(app.lastFrame()).toContain('Installing hog...');
  });
});
