/**
 * HogInstallScreen: offers to install hog, the PostHog command line, and shows
 * the exact command before it runs. Completes at once when hog is installed
 * already or nothing here can install it.
 */

import { Box, Text } from 'ink';
import { Spinner } from '@inkjs/ui';
import { useEffect, useRef, useState } from 'react';
import type { WizardStore } from '@tui/store';
import { Colors, Icons } from '@tui/styles';
import { PickerMenu } from '@tui/primitives/index';
import { useKeyBindings, KeyMatch } from '@tui/hooks/useKeyBindings';
import { useDismissOnAnyKey } from '@tui/hooks/useDismissOnAnyKey';
import { useScreenVisible } from '@tui/hooks/useScreenVisible';
import { analytics } from '@utils/analytics';
import {
  HOG_OFFER_CONTEXT_KEY,
  HogInstallMethod,
  HogOfferAnswer,
  type HogInstallPlan,
  type HogInstallResult,
} from '@shared/hog-project/hog-install';
import type { HogInstaller } from '@tui/services/hog-installer';

interface HogInstallScreenProps {
  store: WizardStore;
  installer: HogInstaller;
}

enum Answer {
  Install = 'install',
  Skip = 'skip',
}

// Longer than a held key's first repeat, so an Enter held from the previous screen can't answer unread.
const QUESTION_READ_GUARD_MS = 1000;

const OUTPUT_LINES = 5;

const CHOICES = [
  { label: 'Install hog', value: Answer.Install },
  { label: 'Not now', value: Answer.Skip },
];

export const HogInstallScreen = ({
  store,
  installer,
}: HogInstallScreenProps) => {
  const [plan] = useState(() =>
    store.session.ci ? null : installer.plan(store.session.installDir),
  );

  useEffect(() => {
    if (!plan) store.setHogInstallDone();
  }, [plan, store]);

  if (!plan) return null;
  return <Offer plan={plan} store={store} installer={installer} />;
};

const Offer = ({
  plan,
  store,
  installer,
}: {
  plan: HogInstallPlan;
  store: WizardStore;
  installer: HogInstaller;
}) => {
  const visible = useScreenVisible();
  const [installing, setInstalling] = useState(false);
  const [result, setResult] = useState<HogInstallResult | null>(null);
  const shown = useRef(false);
  const answered = useRef(false);
  const quietSince = useRef(Date.now());

  useEffect(() => {
    quietSince.current = Date.now();
    if (!visible || shown.current) return;
    shown.current = true;
    analytics.wizardCapture('hog install offer shown', {
      method: plan.method,
    });
  }, [plan, visible]);

  const answer = (choice: Answer): void => {
    if (!visible || answered.current) return;
    answered.current = true;
    analytics.wizardCapture('hog install offer answered', {
      method: plan.method,
      answer: choice,
    });
    if (choice === Answer.Skip) {
      store.setFrameworkContext(HOG_OFFER_CONTEXT_KEY, HogOfferAnswer.Declined);
      store.setHogInstallDone();
      return;
    }

    setInstalling(true);
    void installer.install(plan, store.session.installDir).then((done) => {
      analytics.wizardCapture('hog install finished', {
        method: plan.method,
        success: done.ok,
      });
      store.setFrameworkContext(
        HOG_OFFER_CONTEXT_KEY,
        done.ok ? HogOfferAnswer.Installed : HogOfferAnswer.Failed,
      );
      setResult(done);
    });
  };

  const answerAfterPause = (choice: Answer): void => {
    const now = Date.now();
    const paused = now - quietSince.current >= QUESTION_READ_GUARD_MS;
    quietSince.current = now;
    if (paused) answer(choice);
  };

  useKeyBindings('hog-install', [
    {
      match: KeyMatch.Escape,
      label: 'esc',
      action: 'skip',
      handler: () => {
        if (!installing) answer(Answer.Skip);
      },
    },
  ]);

  if (result) {
    return (
      <Outcome
        plan={plan}
        result={result}
        visible={visible}
        onContinue={() => store.setHogInstallDone()}
      />
    );
  }

  if (installing) {
    return (
      <Box flexDirection="column" flexGrow={1} marginTop={1}>
        <Text bold>{plan.command}</Text>
        <Box marginTop={1}>
          <Spinner label="Installing hog..." />
        </Box>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" flexGrow={1} marginTop={1}>
      <Text>
        Install hog, the PostHog command line? Coding agents use it for PostHog
        work in this project, and builds use it to upload source maps and
        symbols.
      </Text>
      <Box marginTop={1} flexDirection="column">
        <Text>This runs:</Text>
        <Text bold>{plan.command}</Text>
      </Box>
      <Box marginTop={1}>
        <PickerMenu
          options={CHOICES}
          onSelect={(value) =>
            answerAfterPause(Array.isArray(value) ? value[0] : value)
          }
        />
      </Box>
    </Box>
  );
};

/** What to tell a person about running the hog they just installed. */
function runHint(method: HogInstallMethod): string {
  switch (method) {
    case HogInstallMethod.DevDependency:
      return 'Run it in this project with npx hog.';
    case HogInstallMethod.InstallScript:
      return "If your terminal can't find hog, open a new one or add ~/.local/bin to your PATH.";
    case HogInstallMethod.Homebrew:
      return 'Run hog --help to see what it can do.';
  }
}

const Outcome = ({
  plan,
  result,
  visible,
  onContinue,
}: {
  plan: HogInstallPlan;
  result: HogInstallResult;
  visible: boolean;
  onContinue: () => void;
}) => {
  useDismissOnAnyKey(() => {
    if (visible) onContinue();
  });
  const tail = result.output.split('\n').slice(-OUTPUT_LINES).join('\n');

  return (
    <Box flexDirection="column" flexGrow={1} marginTop={1}>
      {result.ok ? (
        <>
          <Text color={Colors.success}>{Icons.check} Installed hog.</Text>
          <Text>{runHint(plan.method)}</Text>
          <Text>
            Run hog auth login once to connect it to your PostHog account.
          </Text>
        </>
      ) : (
        <>
          <Text color={Colors.error}>
            {Icons.warning} Could not install hog. To install it yourself, run:
          </Text>
          <Text bold>{plan.command}</Text>
          {tail && (
            <Box marginTop={1}>
              <Text color={Colors.muted}>{tail}</Text>
            </Box>
          )}
        </>
      )}
      <Box marginTop={1}>
        <Text color={Colors.muted}>Press any key to continue</Text>
      </Box>
    </Box>
  );
};
