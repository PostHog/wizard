/**
 * PortConflictScreen — Modal when all OAuth port candidates are occupied or blocked.
 *
 * Shows every port the wizard tried and asks the user to free them manually.
 */

import { Box, Text } from '@tui/ink';
import { useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import { OAUTH_PORTS } from '@shared/constants';
import { ConfirmationInput, ModalOverlay } from '@tui/primitives/index';

interface PortConflictScreenProps {
  store: WizardStore;
}

export const PortConflictScreen = ({ store }: PortConflictScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  const processInfo = store.portConflictProcess;

  if (!processInfo) return null;

  return (
    <ModalOverlay
      borderColor="#DC9300"
      title="OAuth ports unavailable"
      width={72}
      footer={
        <ConfirmationInput
          message="Retry after freeing or unblocking ports?"
          confirmLabel="Retry [Enter]"
          cancelLabel="Exit [Esc]"
          onConfirm={() => store.resolvePortConflict()}
          onCancel={() => store.requestExit(1)}
        />
      }
    >
      <Text>
        The wizard needs a local port for OAuth. We tried these ports, and each
        one is in use or blocked by the operating system:
      </Text>
      <Box flexDirection="column" marginY={1} paddingLeft={2} gap={0}>
        {OAUTH_PORTS.map((port) => (
          <Text key={port}>
            <Text dimColor>Port </Text>
            <Text bold>{port}</Text>
          </Text>
        ))}
      </Box>
      <Text dimColor>Please free or unblock one of these ports and retry.</Text>
    </ModalOverlay>
  );
};
