import { Box, Text } from '@tui/ink';
import { useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import { IntroScreenLayout } from '@tui/screens/IntroScreenLayout';

interface MigrationIntroScreenProps {
  store: WizardStore;
}

export const MigrationIntroScreen = ({ store }: MigrationIntroScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  const { session } = store;

  const body = (
    <Box flexDirection="column" alignItems="center">
      <Text>Let's migrate this project to PostHog.</Text>
    </Box>
  );

  return (
    <IntroScreenLayout
      installDir={session.installDir}
      body={body}
      programLabel={store.programLabel}
      skillId={session.skillId}
      menuOptions={[
        { label: 'Continue', value: 'continue' },
        { label: 'Cancel', value: 'cancel' },
      ]}
      onSelect={(value) => {
        if (value === 'cancel') {
          store.requestExit(0);
        } else {
          store.completeSetup();
        }
      }}
    />
  );
};
