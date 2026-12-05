import { hogFact } from '@programs/shared/hog-fact';
import {
  HOG_OFFER_CONTEXT_KEY,
  HogOfferAnswer,
} from '@shared/hog-project/hog-install';

vi.mock('@shared/trusted-command', () => ({
  findTrustedBinary: vi.fn(() => null),
  findTrustedCommand: vi.fn(() => null),
  trustedCommandEnv: vi.fn(() => ({ PATH: '/trusted' })),
}));

const session = (answer?: HogOfferAnswer) => ({
  installDir: '/app',
  frameworkContext: answer ? { [HOG_OFFER_CONTEXT_KEY]: answer } : {},
});

describe('hogFact', () => {
  it('tells the agent not to offer hog again once the person declined it or its install failed', () => {
    expect(hogFact(session(HogOfferAnswer.Declined))).toContain(
      "Don't offer it again.",
    );
    expect(hogFact(session(HogOfferAnswer.Failed))).toContain(
      "Don't try again.",
    );
  });

  it('leaves the offer to the agent when nobody offered hog before the run', () => {
    expect(hogFact(session())).not.toMatch(/Don't (offer|try|install)/);
  });
});
