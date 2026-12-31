/**
 * WarehouseIntroScreen — Welcome screen for the data warehouse source flow.
 *
 * Composes IntroScreenLayout with detection-specific state:
 *   - Detection succeeded: lists detected sources (grouped by creation mode),
 *     continue/cancel.
 *   - Detection failed: shows the error via errorView + exit prompt.
 *   - The run can describe the tables from the code: asks before login, because
 *     the login asks for the step's two extra permissions only on a yes.
 *
 * Reads `frameworkContext.detectError` and `frameworkContext.detectedWarehouseSources`
 * set by detectWarehousePrerequisites().
 */

import { Box, Text } from '@tui/ink';
import { useState, useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import { LoadingBox, PickerMenu } from '@tui/primitives/index';
import { IntroScreenLayout } from '@tui/screens/IntroScreenLayout';
import {
  applySharingChoice,
  isSharing,
  resolveSharingOnContinue,
  sharingOptions,
} from '@tui/components/sharing-options';
import { analytics } from '@utils/analytics';
import {
  CATALOG_HINTS_CHOICE_KEY,
  getCatalogHints,
  getDetectedWarehouseSources,
  type CatalogHintsChoice,
  type WarehouseDetectError,
} from '@programs/warehouse-source';

interface WarehouseIntroScreenProps {
  store: WizardStore;
}

type View = 'main' | 'more-info' | 'describe-tables';

const CHOICES: Record<string, CatalogHintsChoice> = {
  'describe-yes': 'describe',
  'describe-no': 'skip',
};

export const WarehouseIntroScreen = ({ store }: WarehouseIntroScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  const [view, setView] = useState<View>('main');
  const showingMoreInfo = view === 'more-info';
  const askingToDescribe = view === 'describe-tables';

  const { session } = store;
  const detectError = session.frameworkContext.detectError as
    | WarehouseDetectError
    | undefined;
  const detected = getDetectedWarehouseSources(session);
  // Detection decides whether to ask about the tables, so a run cannot start before it is done.
  const detecting = !session.detectionComplete;
  const orms = [
    ...new Set(getCatalogHints(session)?.signals.map((s) => s.orm)),
  ].join(', ');

  const start = () => {
    resolveSharingOnContinue(store);
    store.completeSetup();
  };

  // ── Body ────────────────────────────────────────────────────────────

  const body = showingMoreInfo ? (
    <Box flexDirection="column" width={56} flexShrink={0}>
      <Text>
        The wizard is an agent that executes PostHog tasks. Its code is open
        source: <Text color="cyan">https://github.com/PostHog/wizard</Text>.
      </Text>
      <Box flexDirection="column" marginTop={1}>
        <Text>
          The{' '}
          <Text italic color="cyan">
            {store.programLabel}
          </Text>{' '}
          program connects your existing data sources to PostHog's data
          warehouse, so you can query them alongside product data.
        </Text>
      </Box>
    </Box>
  ) : askingToDescribe ? (
    <Box flexDirection="column" width={64} flexShrink={0}>
      <Text bold>Describe your tables from your code?</Text>
      <Box marginTop={1}>
        <Text>
          AI reads the table definitions in this project ({orms}) and sends
          PostHog:
        </Text>
      </Box>
      <Text>{'  • '}short descriptions of your tables and columns</Text>
      <Text>
        {'  • '}suggested joins between your tables and your other data
      </Text>
      <Box marginTop={1}>
        <Text>
          PostHog saves them in your project, where your team and AI features
          can read them. You can edit the descriptions, and your team reviews
          each join before it is used.
        </Text>
      </Box>
      <Box marginTop={1}>
        <Text dimColor>
          Needs two more permissions: edit warehouse tables, and edit the data
          catalog.
        </Text>
      </Box>
    </Box>
  ) : (
    <>
      <Box flexDirection="column" alignItems="center">
        <Text>Let's connect your data to PostHog's data warehouse.</Text>
      </Box>

      {detecting && (
        <Box marginTop={1}>
          <LoadingBox message="Looking for data sources..." />
        </Box>
      )}

      {detected.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>Detected warehouse sources:</Text>
          {detected.map((s) => (
            <Text key={s.kind} dimColor>
              {'  •'} {s.label}
            </Text>
          ))}
        </Box>
      )}
    </>
  );

  // ── Error view ─────────────────────────────────────────────────────

  const errorView = detectError ? (
    <>
      <Box flexDirection="column" marginBottom={1}>
        <Text color="red" bold>
          {'✘'}{' '}
          {detectError.kind === 'bad-directory'
            ? 'Invalid project directory'
            : 'No data warehouse source detected'}
        </Text>
        <Box marginTop={1} flexDirection="column">
          <DetectErrorBody error={detectError} />
        </Box>
      </Box>

      <PickerMenu
        options={[{ label: 'Exit', value: 'exit' }]}
        onSelect={() => store.requestExit(0)}
      />
    </>
  ) : undefined;

  // ── Menu ───────────────────────────────────────────────────────────
  const menuOptions = showingMoreInfo
    ? [{ label: 'Back', value: 'back' }]
    : askingToDescribe
    ? [
        { label: 'Yes, describe them', value: 'describe-yes' },
        { label: 'No, skip this', value: 'describe-no' },
        { label: 'Back', value: 'back' },
      ]
    : [
        ...(detecting ? [] : [{ label: 'Continue', value: 'continue' }]),
        { label: 'More info', value: 'more-info' },
        { label: 'Cancel', value: 'cancel' },
      ];

  // ── Render ─────────────────────────────────────────────────────────

  return (
    <IntroScreenLayout
      installDir={session.installDir}
      showSubtitle={view === 'main'}
      body={body}
      showDetection={view === 'main'}
      programLabel={store.programLabel}
      skillId={session.skillId}
      menuOptions={menuOptions}
      privacyOptions={sharingOptions(isSharing(store))}
      errorView={errorView}
      onSelect={(value) => {
        if (applySharingChoice(store, value)) return;
        if (value === 'cancel') {
          store.requestExit(0);
        } else if (value === 'more-info') {
          setView('more-info');
        } else if (value === 'back') {
          setView('main');
        } else if (value in CHOICES) {
          const choice = CHOICES[value];
          store.setFrameworkContext(CATALOG_HINTS_CHOICE_KEY, choice);
          analytics.wizardCapture('warehouse catalog hints chosen', { choice });
          start();
        } else if (getCatalogHints(session)?.offered) {
          setView('describe-tables');
        } else {
          start();
        }
      }}
    />
  );
};

const DetectErrorBody = ({ error }: { error: WarehouseDetectError }) => {
  switch (error.kind) {
    case 'bad-directory': {
      const reasonText = {
        missing: 'does not exist',
        'not-dir': 'is not a directory',
        unreadable: 'could not be accessed',
      }[error.reason];
      return (
        <>
          <Text>This path {reasonText}:</Text>
          <Text dimColor>
            {'  '}
            {error.path}
          </Text>
        </>
      );
    }

    case 'no-sources':
      return (
        <>
          <Text>No supported data source was detected in this project.</Text>
          <Box marginTop={1} flexDirection="column">
            <Text dimColor>
              The wizard looks for databases (Postgres, MySQL, MongoDB, …) and
              API-key sources like Stripe in your dependencies and .env keys.
            </Text>
            <Text dimColor>
              Run this command from your project root, or set a source up
              directly at{' '}
              <Text color="cyan">https://posthog.com/docs/data-warehouse</Text>.
            </Text>
          </Box>
        </>
      );
  }
};
