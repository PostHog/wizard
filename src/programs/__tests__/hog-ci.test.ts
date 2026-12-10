import { hogCiInputs } from '@programs/shared/hog-ci';
import {
  HOG_FOUND_CONTEXT_KEY,
  HOG_OFFER_CONTEXT_KEY,
  HogOfferAnswer,
  hogMachine,
} from '@shared/hog-install';

const check = vi.spyOn(hogMachine, 'check');

const session = (
  frameworkContext: Record<string, unknown> = {},
  ci = false,
) => ({
  ci,
  installDir: '/app',
  frameworkContext,
});

describe('hogCiInputs', () => {
  beforeEach(() => {
    check.mockReturnValue({ hog: null, plan: null });
  });

  it('leaves the step to the report in CI, or once the person declined hog or its install failed', () => {
    const declined = session({
      [HOG_OFFER_CONTEXT_KEY]: HogOfferAnswer.Declined,
    });
    const failed = session({ [HOG_OFFER_CONTEXT_KEY]: HogOfferAnswer.Failed });
    const ci = session({}, true);

    expect(hogCiInputs(declined, 'https://us.posthog.com')).toBeNull();
    expect(hogCiInputs(failed, 'https://us.posthog.com')).toBeNull();
    expect(hogCiInputs(ci, 'https://us.posthog.com')).toBeNull();
  });

  it("gives the found hog's absolute path to run it by, or sends the agent to install_hog for one", () => {
    const found = session({
      [HOG_FOUND_CONTEXT_KEY]: { path: '/home/example/.local/bin/hog' },
    });
    const installedBefore = session({
      [HOG_OFFER_CONTEXT_KEY]: HogOfferAnswer.Installed,
    });

    expect(hogCiInputs(found, 'https://us.posthog.com')?.hog).toContain(
      'installed at `/home/example/.local/bin/hog`. Run it by that path.',
    );
    expect(
      hogCiInputs(installedBefore, 'https://us.posthog.com')?.hog,
    ).toContain('Call install_hog');
    expect(hogCiInputs(session(), 'https://us.posthog.com')?.hog).toContain(
      "isn't installed",
    );
  });

  it("logs hog in to the run's cloud region, or to the run's own host", () => {
    const login = (appHost: string) =>
      hogCiInputs(session(), appHost)?.loginCommand;

    expect(login('https://us.posthog.com')).toBe(
      'hog auth login --region us -o json',
    );
    expect(login('https://eu.posthog.com/')).toBe(
      'hog auth login --region eu -o json',
    );
    expect(login('https://posthog.example.com/')).toBe(
      'hog auth login --host https://posthog.example.com -o json',
    );
  });
});
