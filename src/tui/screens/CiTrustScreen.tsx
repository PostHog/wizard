/**
 * CiTrustScreen: after an error tracking run, says what happened to the
 * request for PostHog to trust the repository's GitHub Actions jobs, and who
 * approves it.
 */

import { Box, Text, useInput } from 'ink';
import { useEffect, useRef } from 'react';
import type { WizardStore } from '@tui/store';
import { Colors, Icons } from '@tui/styles';
import { isIgnoredForDismiss } from '@tui/hooks/useDismissOnAnyKey';
import { useScreenVisible } from '@tui/hooks/useScreenVisible';
import { openTrackedLink } from '@utils/links';
import { analytics } from '@utils/analytics';
import {
  CI_TRUST_CONTEXT_KEY,
  type CiTrustRequest,
} from '@shared/hog-project/ci-trust-policy';

// Longer than a held key's first repeat, so a key held from the outro can't skip this screen unread.
const READ_GUARD_MS = 1000;

// PostHog writes the approvers' names and the link, so control characters never reach the terminal.
function clean(text: string): string {
  return [...text]
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code > 0x1f && (code < 0x7f || code > 0x9f);
    })
    .join('');
}

export const CiTrustScreen = ({ store }: { store: WizardStore }) => {
  const request = store.session.frameworkContext[CI_TRUST_CONTEXT_KEY] as
    | CiTrustRequest
    | undefined;
  const visible = useScreenVisible();
  const shownAt = useRef(Date.now());

  useEffect(() => {
    if (!request) store.setCiTrustDismissed();
  }, [request, store]);

  const opensLink = request?.status === 'pending' && request.canApprove;

  useInput((_input, key) => {
    if (!visible || !request || isIgnoredForDismiss(key)) return;
    if (Date.now() - shownAt.current < READ_GUARD_MS) return;

    if (opensLink && key.return) {
      openTrackedLink(request.approvalUrl, 'ci trust approval', {
        skipUtm: true,
      });
    }
    analytics.wizardCapture('ci trust policy dismissed', {
      status: request.status,
      opened: opensLink && key.return,
    });
    store.setCiTrustDismissed();
  });

  if (!request) return null;

  const jobs = `GitHub Actions jobs in ${clean(request.repository)}`;
  return (
    <Box flexDirection="column" flexGrow={1} marginTop={1}>
      {request.status === 'approved' && (
        <Text color={Colors.success}>
          {Icons.check} {jobs} can upload to PostHog with hog, without a stored
          key.
        </Text>
      )}

      {request.status === 'pending' && (
        <>
          <Text bold>One more step for uploads from CI</Text>
          <Text>
            Once an organization admin approves it, {jobs} upload to PostHog
            with hog, without a stored key.
          </Text>
          <Box marginTop={1} flexDirection="column">
            {request.canApprove ? (
              <Text>You're an admin, so you can approve it yourself:</Text>
            ) : (
              <Text>
                You can't approve it yourself.{' '}
                {request.approvers.length > 0
                  ? `Send this link to an admin: ${request.approvers
                      .map(clean)
                      .join(', ')}.`
                  : 'Send this link to an organization admin.'}
              </Text>
            )}
            <Text bold>{clean(request.approvalUrl)}</Text>
          </Box>
        </>
      )}

      {request.status === 'failed' && (
        <>
          <Text color={Colors.error}>
            {Icons.warning} Could not ask PostHog to trust {jobs}:{' '}
            {clean(request.reason)}.
          </Text>
          <Text>To ask yourself, run this in the repository:</Text>
          <Text bold>{request.command}</Text>
        </>
      )}

      <Box marginTop={1}>
        <Text color={Colors.muted}>
          {opensLink
            ? 'Press Enter to open the link, or any other key to continue'
            : 'Press any key to continue'}
        </Text>
      </Box>
    </Box>
  );
};
