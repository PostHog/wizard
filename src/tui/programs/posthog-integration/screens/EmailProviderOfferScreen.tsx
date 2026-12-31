import { Box, Text } from '@tui/ink';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import { guideEmailSetup } from '../email-setup';
import { PickerMenu } from '@tui/primitives/index';
import { useKeyBindings, KeyMatch } from '@tui/hooks/useKeyBindings';
import { useScreenVisible } from '@tui/hooks/useScreenVisible';
import {
  EmailProviderOfferAnswer,
  emailProviderOffer,
  reportEmailProviderOfferAnswered,
  reportEmailProviderOfferShown,
  type EmailProviderOffer,
} from '@programs/posthog-integration';

interface EmailProviderOfferScreenProps {
  store: WizardStore;
}

export const EmailProviderOfferScreen = ({
  store,
}: EmailProviderOfferScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getVersion(),
  );
  const [offer] = useState(() => emailProviderOffer(store.session));

  useEffect(() => {
    if (!offer) store.setEmailProviderOfferDone();
  }, [offer, store]);

  if (!offer) return null;
  if (store.followUp) return <Text>{store.currentStage?.stage}</Text>;
  return <OfferFlow offer={offer} store={store} />;
};

function useAnswerOnce(offer: EmailProviderOffer, visible: boolean) {
  const shown = useRef(false);
  const answered = useRef(false);

  useEffect(() => {
    if (!visible || shown.current) return;
    shown.current = true;
    reportEmailProviderOfferShown(offer);
  }, [offer, visible]);

  useEffect(
    () => () => {
      if (!shown.current || answered.current) return;
      reportEmailProviderOfferAnswered(offer, EmailProviderOfferAnswer.Skipped);
    },
    [offer],
  );

  return (answer: EmailProviderOfferAnswer): boolean => {
    if (!shown.current || answered.current) return false;
    answered.current = true;
    reportEmailProviderOfferAnswered(offer, answer);
    return true;
  };
}

const OfferFlow = ({
  offer,
  store,
}: {
  offer: EmailProviderOffer;
  store: WizardStore;
}) => {
  const visible = useScreenVisible();

  const answerOnce = useAnswerOnce(offer, visible);

  const answer = (choice: EmailProviderOfferAnswer): void => {
    if (!answerOnce(choice)) return;
    if (choice !== EmailProviderOfferAnswer.Yes) {
      store.setEmailProviderOfferDone();
      return;
    }
    store.setCurrentStage('Getting your email setup ready…');
    store.setFollowUp((signal) => guideEmailSetup(store, offer, signal));
  };

  return <QuestionPicker visible={visible} onAnswer={answer} />;
};

// Longer than a held key's first repeat on default desktop settings, so an Enter held from the previous screen can't answer yes unread.
const QUESTION_READ_GUARD_MS = 1000;

const QUESTION =
  "If your app's emails go through PostHog, their deliveries, opens and " +
  'clicks can show up next to your product analytics, so you can see what ' +
  'your emails lead to. Want to try sending a transactional email through ' +
  'PostHog?';

const CHOICES = [
  { label: 'Yes, show me how', value: EmailProviderOfferAnswer.Yes },
  { label: 'Not now', value: EmailProviderOfferAnswer.NotNow },
  { label: 'No thanks', value: EmailProviderOfferAnswer.No },
];

const QuestionPicker = ({
  visible,
  onAnswer,
}: {
  visible: boolean;
  onAnswer: (choice: EmailProviderOfferAnswer) => void;
}) => {
  const quietSince = useRef(Date.now());
  useEffect(() => {
    quietSince.current = Date.now();
  }, [visible]);

  const answerAfterPause = (choice: EmailProviderOfferAnswer): void => {
    const now = Date.now();
    const paused = now - quietSince.current >= QUESTION_READ_GUARD_MS;
    quietSince.current = now;
    if (visible && paused) onAnswer(choice);
  };

  useKeyBindings('email-provider-offer', [
    {
      match: KeyMatch.Escape,
      label: 'esc',
      action: 'skip',
      handler: () => {
        if (visible) onAnswer(EmailProviderOfferAnswer.Skipped);
      },
    },
  ]);

  return (
    <Box flexDirection="column" flexGrow={1} marginTop={1}>
      <Text>{QUESTION}</Text>
      <Box marginTop={1}>
        <PickerMenu
          options={CHOICES}
          onSelect={(value) =>
            answerAfterPause(Array.isArray(value) ? value[0] : value)
          }
        />
      </Box>
    </Box>
  );
};
