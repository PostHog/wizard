import { Box, Text } from 'ink';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import { ConfirmationInput, ModalOverlay } from '@tui/primitives/index';
import { Icons } from '@tui/styles';
import { analytics } from '@utils/analytics';

interface SettingsOverrideScreenProps {
  store: WizardStore;
}

export const SettingsOverrideScreen = ({
  store,
}: SettingsOverrideScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  const [feedback, setFeedback] = useState<string | null>(null);
  const conflicts = store.settingsConflicts?.filter((c) => c.writable);

  const hasConflicts = Boolean(conflicts && conflicts.length > 0);
  useEffect(() => {
    if (hasConflicts) {
      analytics.wizardCapture('settings conflict shown', { kind: 'override' });
    }
  }, [hasConflicts]);

  if (!conflicts || conflicts.length === 0) {
    return null;
  }

  return (
    <ModalOverlay
      borderColor="red"
      title={`${Icons.warning} Settings conflict`}
      width={64}
      feedback={feedback ? `${Icons.warning} ${feedback}` : null}
      footer={
        <ConfirmationInput
          message="Move the file aside for this run and continue?"
          confirmLabel="Backup & continue [Enter]"
          cancelLabel="Exit [Esc]"
          onConfirm={() => {
            analytics.wizardCapture('settings conflict accepted', {
              kind: 'override',
            });
            const ok = store.backupAndFixSettingsOverride();
            if (!ok) {
              setFeedback('Could not back up the settings file.');
            }
          }}
          onCancel={() => store.requestExit(1)}
        />
      }
    >
      {conflicts.map((conflict) => (
        <Box key={conflict.path} flexDirection="column" marginBottom={1}>
          <Text>
            Your settings file at <Text bold>{conflict.path}</Text> sets:
          </Text>
          <Box flexDirection="column" paddingLeft={2}>
            {conflict.keys.map((key) => (
              <Text key={key}>
                {Icons.bullet}{' '}
                <Text color="yellow" bold>
                  {key}
                </Text>
              </Text>
            ))}
          </Box>
        </Box>
      ))}
      <Text dimColor>
        These settings override credentials and prevent the Wizard from reaching
        the PostHog LLM Gateway. We can back up the file and continue.
      </Text>
    </ModalOverlay>
  );
};
