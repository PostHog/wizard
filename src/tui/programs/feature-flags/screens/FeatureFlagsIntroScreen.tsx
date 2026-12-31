import { Box, Text } from '@tui/ink';
import type { ReactNode } from 'react';
import { useState, useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import {
  findProgramConfig,
  noFrameworkOutro,
  pickLeavesRunProject,
} from '@programs';
import { leaveWithNothingToSetUp } from '@tui/nothing-to-set-up';
import {
  FEATURE_FLAGS_STEP_SKILL_ID,
  FEATURE_FLAGS_UNSUPPORTED,
} from '@programs/feature-flags';
import { LoadingBox } from '@tui/primitives/index';
import { IntroScreenLayout } from '@tui/screens/IntroScreenLayout';
import { SkillSourceInfo, useSkillEntry } from '@tui/screens/SkillSourceInfo';

interface FeatureFlagsIntroScreenProps {
  store: WizardStore;
}

const CANCEL_ONLY_MENU = [{ label: 'Cancel', value: 'cancel' }];

export const FeatureFlagsIntroScreen = ({
  store,
}: FeatureFlagsIntroScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  const [showingMoreInfo, setShowingMoreInfo] = useState(false);
  const { session } = store;
  const { skillEntry, fetchFailed } = useSkillEntry(
    FEATURE_FLAGS_STEP_SKILL_ID,
  );

  const body = showingMoreInfo ? (
    <Box flexDirection="column" width={56}>
      <Box marginBottom={1}>
        <Text>
          The Wizard is an agent, it's here to help you set up PostHog. Its code
          is open source:{' '}
          <Text color="cyan">https://github.com/PostHog/wizard</Text>
        </Text>
      </Box>

      <Box marginBottom={1}>
        <Text>
          Feature flags let you ship code turned off, roll it out to a
          percentage of users or a chosen group, and switch it off in seconds
          without a deploy. The same flags run your experiments.
        </Text>
      </Box>

      <Text>
        The{' '}
        <Text color="cyan" italic>
          feature-flags
        </Text>{' '}
        program creates example flags in PostHog, off at 0% rollout: one for
        your backend and one for your frontend, for each side your app has. It
        installs and initializes the PostHog SDKs if needed, evaluates each flag
        once in your code, and writes a report on how to turn them on.
      </Text>
      <Box marginTop={1}>
        <SkillSourceInfo
          skillId={FEATURE_FLAGS_STEP_SKILL_ID}
          skillEntry={skillEntry}
          fetchFailed={fetchFailed}
        />
      </Box>
    </Box>
  ) : (
    <Box flexDirection="column" alignItems="center">
      <Text>
        Let's add your first feature flag, so you can ship safely and control
        rollouts.
      </Text>
    </Box>
  );

  const menuOptions = showingMoreInfo
    ? [{ label: 'Back', value: 'back' }]
    : [
        { label: 'Continue', value: 'continue' },
        { label: 'More info', value: 'more-info' },
        { label: 'Cancel', value: 'cancel' },
      ];

  const menuActions: Record<string, () => void> = {
    cancel: () => store.requestExit(0),
    'more-info': () => setShowingMoreInfo(true),
    back: () => setShowingMoreInfo(false),
    continue: () => store.completeSetup(),
  };

  const selectMenuAction = (value: string) => menuActions[value]?.();
  const program = findProgramConfig(store.router.activeProgram);
  // The pick after login takes the run to another project, so this one's framework does not block it.
  const picksLater =
    program !== undefined &&
    session.detectionComplete &&
    pickLeavesRunProject(session, program);
  const blockedBody = picksLater ? null : bodyThatBlocksContinue(session);
  // With no framework here and no other project to pick, leaving is a nothing-to-set-up ending.
  const leaveBlocked = (): void =>
    session.detectionComplete && session.integration === null
      ? leaveWithNothingToSetUp(
          store,
          noFrameworkOutro({
            docsLabel: 'Set feature flags up manually:',
            docsUrl: 'https://posthog.com/docs/feature-flags',
          }),
        )
      : store.requestExit(0);

  if (blockedBody) {
    return (
      <IntroScreenLayout
        installDir={session.installDir}
        body={blockedBody}
        showDetection={false}
        programLabel={store.programLabel}
        skillId={session.skillId}
        menuOptions={CANCEL_ONLY_MENU}
        onSelect={leaveBlocked}
      />
    );
  }

  return (
    <IntroScreenLayout
      installDir={session.installDir}
      body={body}
      showDetection={!showingMoreInfo}
      programLabel={store.programLabel}
      skillId={session.skillId}
      menuOptions={menuOptions}
      onSelect={selectMenuAction}
    />
  );
};

function bodyThatBlocksContinue(
  session: WizardStore['session'],
): ReactNode | null {
  if (!session.detectionComplete) return DETECTING_FRAMEWORK_BODY;
  if (session.integration === null) return UNDETECTED_FRAMEWORK_BODY;
  if (FEATURE_FLAGS_UNSUPPORTED.has(session.integration)) {
    return UNSUPPORTED_FRAMEWORK_BODY;
  }
  if (!session.unsupportedVersion) return null;
  const { current, minimum, docsUrl } = session.unsupportedVersion;
  return (
    <Box flexDirection="column" alignItems="center" width={64}>
      <Text color="#DC9300">
        Version {current} is not supported by the wizard. Please upgrade to{' '}
        {minimum} or later.
      </Text>
      <Box marginTop={1}>
        <Text dimColor>Manual setup guide: {docsUrl}</Text>
      </Box>
    </Box>
  );
}

const DETECTING_FRAMEWORK_BODY: ReactNode = (
  <Box marginY={1}>
    <LoadingBox message="Detecting project framework..." />
  </Box>
);

const UNDETECTED_FRAMEWORK_BODY: ReactNode = (
  <Box flexDirection="column" alignItems="center" width={64}>
    <Text>Could not detect your project's framework.</Text>
    <Box marginTop={1}>
      <Text dimColor>
        The feature-flags program needs a supported framework. Run the wizard
        from your app's root directory.
      </Text>
    </Box>
  </Box>
);

const UNSUPPORTED_FRAMEWORK_BODY: ReactNode = (
  <Box flexDirection="column" alignItems="center" width={64}>
    <Text>The wizard cannot set up feature flags for this framework yet.</Text>
    <Box marginTop={1}>
      <Text dimColor>
        Manual setup guide: https://posthog.com/docs/feature-flags
      </Text>
    </Box>
  </Box>
);
