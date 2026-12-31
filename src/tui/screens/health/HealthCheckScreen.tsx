/**
 * HealthCheckScreen — Program screen between Intro and Auth.
 *
 * Three states:
 *   1. Checking: spinner while health check runs
 *   2. Healthy: isComplete returns true, router auto-advances to Auth
 *   3. Blocking outage: shows the affected services and exits
 */

import { Box, Text } from '@tui/ink';
import { useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import {
  ConfirmationInput,
  LoadingBox,
  ModalOverlay,
} from '@tui/primitives/index';
import { Icons } from '@tui/styles';
import { ServiceHealthList } from '@tui/components/ServiceHealthList';
import { getBlockingServiceKeys } from '@shared/health-checks/readiness';
import { ServiceHealthStatus } from '@shared/health-checks/types';
import { abortOnScreens } from '@tui/abort';
import { ErrorCodes } from '@shared/errors';

interface HealthCheckScreenProps {
  store: WizardStore;
}

export const HealthCheckScreen = ({ store }: HealthCheckScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  const result = store.session.readinessResult;

  // Still checking — show spinner
  if (!result) {
    return (
      <Box
        flexDirection="column"
        flexGrow={1}
        alignItems="center"
        justifyContent="center"
      >
        <LoadingBox message="Checking service status..." />
      </Box>
    );
  }

  const blockingKeys = getBlockingServiceKeys(result.health);
  if (blockingKeys.length === 0) return null;

  const isNoConnection =
    result.health.skillsOrigin.status === ServiceHealthStatus.NoConnection;
  const docsUrl = store.session.frameworkConfig?.metadata.docsUrl;
  const exit = () =>
    void abortOnScreens(store, {
      code: ErrorCodes.EnvServiceOutage,
      message: 'Exited due to service outage.',
    });

  return (
    <ModalOverlay
      borderColor={isNoConnection ? 'yellow' : 'red'}
      title="Ongoing service disruptions"
      width={72}
      footer={
        <ConfirmationInput
          message=""
          confirmLabel=""
          cancelLabel="Exit [Esc]"
          onConfirm={exit}
          onCancel={exit}
        />
      }
    >
      <Box flexDirection="column" marginBottom={1}>
        <Box marginBottom={1}>
          <Text>
            <Text color="red">{Icons.squareFilled}</Text>
            <Text dimColor> Down </Text>
            <Text color="#DC9300">{Icons.squareFilled}</Text>
            <Text dimColor> Degraded </Text>
            <Text color="gray">{Icons.squareFilled}</Text>
            <Text dimColor> No connection</Text>
          </Text>
        </Box>

        <ServiceHealthList
          health={result.health}
          filterKeys={blockingKeys}
          showHealthy={false}
        />
      </Box>

      <Text dimColor>
        The Wizard can't download the skills it needs — neither GitHub Releases
        nor PostHog's mirror is reachable right now.
      </Text>

      {docsUrl && (
        <Box marginTop={1}>
          <Text>
            Set up manually: <Text color="cyan">{docsUrl}</Text>
          </Text>
        </Box>
      )}
    </ModalOverlay>
  );
};
