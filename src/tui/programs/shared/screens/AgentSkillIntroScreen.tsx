/**
 * AgentSkillIntroScreen — Default intro for generic agent-skill programs.
 *
 * Programs that need a different intro ship their own screen component
 * (see programs/audit/screens/AuditIntroScreen.tsx).
 */

import { Box, Text } from '@tui/ink';
import type { ReactNode } from 'react';
import { useState, useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import { IntroScreenLayout } from '@tui/screens/IntroScreenLayout';
import { SkillSourceInfo, useSkillEntry } from '@tui/screens/SkillSourceInfo';

interface AgentSkillIntroScreenProps {
  store: WizardStore;
}

export const AgentSkillIntroScreen = ({
  store,
}: AgentSkillIntroScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  const [showingMoreInfo, setShowingMoreInfo] = useState(false);

  const { session } = store;
  const skillId = session.skillId ?? 'unknown';
  const { skillEntry, fetchFailed } = useSkillEntry(skillId);

  let body: ReactNode;

  if (showingMoreInfo) {
    body = (
      <Box flexDirection="column" width={56} flexShrink={0}>
        <Box flexDirection="column" marginBottom={1}>
          <Text>
            The wizard is an agent that executes PostHog tasks. Its code is open
            source: <Text color="cyan">https://github.com/PostHog/wizard</Text>
          </Text>
        </Box>
        <SkillSourceInfo
          skillId={skillId}
          skillEntry={skillEntry}
          fetchFailed={fetchFailed}
        />
        <Box marginTop={1}>
          <Text dimColor>
            {skillEntry?.name ?? (fetchFailed ? skillId : 'Loading...')}
          </Text>
        </Box>
      </Box>
    );
  } else {
    body = (
      <Text>
        Let's run the{' '}
        <Text italic color="cyan">
          {skillId}
        </Text>{' '}
        skill.
      </Text>
    );
  }

  const menuOptions = showingMoreInfo
    ? [{ label: 'Back', value: 'back' }]
    : [
        { label: 'Continue', value: 'continue' },
        { label: 'More info', value: 'more-info' },
        { label: 'Cancel', value: 'cancel' },
      ];

  const handleSelect = (value: string) => {
    if (value === 'cancel') store.requestExit(0);
    else if (value === 'more-info') setShowingMoreInfo(true);
    else if (value === 'back') setShowingMoreInfo(false);
    else store.completeSetup();
  };

  return (
    <IntroScreenLayout
      installDir={session.installDir}
      showSubtitle={!showingMoreInfo}
      body={body}
      showDetection={!showingMoreInfo}
      programLabel={store.programLabel}
      skillId={session.skillId}
      menuOptions={menuOptions}
      onSelect={handleSelect}
    />
  );
};
