import { hogCiInputs } from '@programs/shared/hog-ci';
import {
  HOG_FOUND_CONTEXT_KEY,
  HOG_OFFER_CONTEXT_KEY,
  HogOfferAnswer,
  hogMachine,
} from '@shared/hog-install';

const check = vi.spyOn(hogMachine, 'check');

const session = (frameworkContext: Record<string, unknown> = {}) => ({
  installDir: '/app',
  frameworkContext,
});

describe('hogCiInputs', () => {
  beforeEach(() => {
    check.mockReturnValue({ hog: null, plan: null });
  });

  it('leaves the step to the report once the person declined hog or its install failed', () => {
    const declined = session({
      [HOG_OFFER_CONTEXT_KEY]: HogOfferAnswer.Declined,
    });
    const failed = session({ [HOG_OFFER_CONTEXT_KEY]: HogOfferAnswer.Failed });

    expect(hogCiInputs(declined, 'https://us.posthog.com')).toBeNull();
    expect(hogCiInputs(failed, 'https://us.posthog.com')).toBeNull();
  });

  it('says how to run the hog the run found, or how to reach one it cannot run yet', () => {
    const found = session({
      [HOG_FOUND_CONTEXT_KEY]: {
        path: '/home/example/.local/bin/hog',
        shellCommand: '~/.local/bin/hog',
      },
    });
    const projectHog = session({
      [HOG_FOUND_CONTEXT_KEY]: {
        path: '/app/node_modules/.bin/hog',
        shellCommand: null,
      },
    });
    const installedBefore = session({
      [HOG_OFFER_CONTEXT_KEY]: HogOfferAnswer.Installed,
    });

    expect(hogCiInputs(found, 'https://us.posthog.com')?.hog).toContain(
      'Run it as `~/.local/bin/hog`.',
    );
    expect(hogCiInputs(projectHog, 'https://us.posthog.com')?.hog).toContain(
      'Call install_hog',
    );
    expect(
      hogCiInputs(installedBefore, 'https://us.posthog.com')?.hog,
    ).toContain('Call install_hog');
    expect(hogCiInputs(session(), 'https://us.posthog.com')?.hog).toContain(
      "isn't installed, and the person hasn't been offered it",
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
