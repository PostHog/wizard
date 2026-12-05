import { vi, it, expect, afterEach, beforeEach, describe } from 'vitest';
import { render, cleanup } from 'ink-testing-library';
import { WizardStore } from '@tui/store';
import { ScreenId } from '@tui/screen-ids';
import { KeyboardHintsProvider } from '@tui/hooks/useKeyboardHints';
import { ScreenVisibleContext } from '@tui/hooks/useScreenVisible';
import { CiTrustScreen } from '@tui/screens/CiTrustScreen';
import {
  CI_TRUST_CONTEXT_KEY,
  type CiTrustRequest,
} from '@shared/hog-project/ci-trust-policy';
import { HostResolution } from '@shared/host-resolution';
import { OutroKind } from '@shared/outro';
import { RunPhase } from '@shared/run-state';
import { WizardReadiness } from '@shared/health-checks/readiness';
import { openTrackedLink } from '@utils/links';
import { buildSession } from '@programs';

vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));
vi.mock('@utils/links', () => ({ openTrackedLink: vi.fn() }));
vi.mock('@utils/analytics');

const URL = 'https://us.posthog.com/approve/example';
const ENTER = '\r';

const delay = () => new Promise((resolve) => setTimeout(resolve, 30));

/** An error tracking store after a successful run and its outro, with the run's request in context. */
function storeAfterOutro(request: CiTrustRequest): WizardStore {
  const store = new WizardStore('error-tracking');
  store.launch(buildSession({ installDir: '/app' }));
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
  store.setHogInstallDone();
  store.setRunPhase(RunPhase.Running);
  store.setFrameworkContext(CI_TRUST_CONTEXT_KEY, request);
  store.setRunPhase(RunPhase.Completed);
  store.setOutroData({ kind: OutroKind.Success, message: 'Done' });
  store.setOutroDismissed();
  return store;
}

function setup(request: CiTrustRequest) {
  const store = storeAfterOutro(request);
  const app = render(
    <KeyboardHintsProvider>
      <ScreenVisibleContext.Provider value>
        <CiTrustScreen store={store} />
      </ScreenVisibleContext.Provider>
    </KeyboardHintsProvider>,
  );
  const press = async (key: string) => {
    await delay();
    vi.setSystemTime(Date.now() + 1000);
    app.stdin.write(key);
    await delay();
  };
  const frame = () => app.lastFrame()?.replace(/\s+/g, ' ') ?? '';
  return { store, press, frame };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('the CI trust request', () => {
  it('follows the outro, names the admins when the person cannot approve, and moves on at a key', async () => {
    const { store, press, frame } = setup({
      status: 'pending',
      repository: 'example-org/example-app',
      approvalUrl: URL,
      canApprove: false,
      approvers: ['Ada Example', 'Grace Example'],
    });

    expect(store.router.resolve(store)).toBe(ScreenId.CiTrust);
    expect(frame()).toContain(
      "You can't approve it yourself. Send this link to an admin: Ada Example, Grace Example.",
    );
    expect(frame()).toContain(URL);

    await press(ENTER);

    expect(openTrackedLink).not.toHaveBeenCalled();
    expect(store.ciTrustDismissed).toBe(true);
    expect(store.router.resolve(store)).toBe(ScreenId.Exit);
  });

  it('opens the link on Enter for a person who can approve', async () => {
    const { press, frame } = setup({
      status: 'pending',
      repository: 'example-org/example-app',
      approvalUrl: URL,
      canApprove: true,
      approvers: [],
    });

    expect(frame()).toContain('so you can approve it yourself');

    await press(ENTER);

    expect(openTrackedLink).toHaveBeenCalledWith(URL, 'ci trust approval', {
      skipUtm: true,
    });
  });

  it('names the command to run when the request failed', () => {
    const { frame } = setup({
      status: 'failed',
      repository: 'example-org/example-app',
      reason: "the setup agent's login can't ask for it",
      command:
        'hog ci setup --scope error_tracking:write --preset branch_push=main',
    });

    expect(frame()).toContain(
      'hog ci setup --scope error_tracking:write --preset branch_push=main',
    );
  });
});
