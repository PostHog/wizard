import { Box, Text } from '@tui/ink';
import { useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import { PickerMenu } from '@tui/primitives/index';
import { Colors, Icons } from '@tui/styles';
import { PRICING_NOTE } from '@tools';

export const SelfDrivingIntroScreen = ({ store }: { store: WizardStore }) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  return (
    <Box flexDirection="column">
      <Box flexDirection="column" marginBottom={1}>
        <Text bold color={Colors.accent}>
          PostHog Self-driving
        </Text>
        <Text dimColor>
          PostHog watches how people use your product, finds issues, and
          proposes fixes.
        </Text>
      </Box>

      <Box flexDirection="column" marginBottom={1}>
        <Text>The wizard will:</Text>
        <Box paddingLeft={2} flexDirection="column">
          <Text>{Icons.bullet} Sign you in to PostHog</Text>
          <Text>{Icons.bullet} Check that GitHub is connected</Text>
          <Text>
            {Icons.bullet} Turn on the signal sources and scouts this project
            supports
          </Text>
          <Text>{Icons.bullet} Start your first report</Text>
        </Box>
        <Box marginTop={1}>
          <Text dimColor>
            About two minutes, with one or two questions. Nothing in this
            directory changes. {PRICING_NOTE}
          </Text>
        </Box>
      </Box>

      <PickerMenu
        options={[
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
    </Box>
  );
};
