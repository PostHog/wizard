/**
 * AuthErrorScreen — Shown when the PostHog LLM Gateway returns a 401.
 *
 * Distinct causes, most specific first:
 *  0. The OAuth grant is gone — a pre-run refresh already got `invalid_grant`
 *     from the token endpoint. Re-running is the whole fix.
 *  1. The PostHog API key itself was rejected — bad prefix, missing scope,
 *     expired, or wrong region.
 */

import { Box, Text } from '@tui/ink';
import { useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import { Colors } from '@tui/styles';
import { useDismissOnAnyKey } from '@tui/hooks/useDismissOnAnyKey';
import { wizardCommand } from '@shared/launcher';

interface AuthErrorScreenProps {
  store: WizardStore;
}

export const AuthErrorScreen = ({ store }: AuthErrorScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  useDismissOnAnyKey(() => store.requestExit(1));

  const detail = store.authErrorDetail;
  const sessionExpired = detail?.sessionExpired ?? false;
  const logFilePath = detail?.logFilePath;

  return (
    <Box flexDirection="column" flexGrow={1}>
      <Text color="red" bold>
        {'✘'} Authentication error
      </Text>

      {sessionExpired ? (
        <>
          <Box flexDirection="column" marginTop={1}>
            <Text>
              Your PostHog login expired while the wizard was running, so the
              LLM Gateway rejected it (401). Nothing on this machine is
              misconfigured — the session simply ran out.
            </Text>
          </Box>

          <Box marginTop={1}>
            <Text dimColor>Re-run the wizard and log in again:</Text>
          </Box>

          <Box flexDirection="column" marginTop={1} paddingLeft={2}>
            <Text color="cyan">{wizardCommand()}</Text>
          </Box>

          <Box marginTop={1}>
            <Text dimColor>
              Any files the agent already wrote are still in your project.
            </Text>
          </Box>
        </>
      ) : (
        <>
          <Box flexDirection="column" marginTop={1}>
            <Text>
              The PostHog LLM Gateway rejected the API key. Common causes:
            </Text>
          </Box>

          <Box flexDirection="column" marginTop={1} paddingLeft={2}>
            <Text>
              {'•'} Wrong key type — pass a personal API key (
              <Text color="cyan">phx_xxx</Text>).
            </Text>
            <Text dimColor>
              {'  '}pha_ is an OAuth access token, phc_ is a project key.
            </Text>
            <Text>
              {'•'} Missing scope — the key needs{' '}
              <Text color="cyan">llm_gateway:read</Text>.
            </Text>
            <Text>{'•'} Expired or revoked key.</Text>
            <Text>
              {'•'} Region mismatch — <Text color="cyan">--region</Text> must
              match where the key was issued (us vs eu).
            </Text>
          </Box>
        </>
      )}

      {logFilePath && (
        <Box marginTop={1}>
          <Text dimColor>Verbose log: {logFilePath}</Text>
        </Box>
      )}

      <Box marginTop={1}>
        <Text color={Colors.muted}>Press any key to exit</Text>
      </Box>
    </Box>
  );
};
