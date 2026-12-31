/**
 * HogInstallScreen: offers to install hog, the PostHog command line, and shows
 * the exact command before it runs. Completes at once when hog is installed
 * already or nothing here can install it.
 */

import { Box, Text } from '@tui/ink';
import { Spinner } from '@inkjs/ui';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import { Colors, Icons } from '@tui/styles';
import { PickerMenu } from '@tui/primitives/index';
import { useKeyBindings, KeyMatch } from '@tui/hooks/useKeyBindings';
import { useDismissOnAnyKey } from '@tui/hooks/useDismissOnAnyKey';
import { useScreenVisible } from '@tui/hooks/useScreenVisible';
import { analytics } from '@utils/analytics';
import {
  HOG_FOUND_CONTEXT_KEY,
  HOG_OFFER_CONTEXT_KEY,
  HogInstallMethod,
  HogOfferAnswer,
  hogMachine,
  toHogFound,
  type HogInstallOutcome,
  type HogInstallPlan,
} from '@shared/hog-install';

interface HogInstallScreenProps {
  store: WizardStore;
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

export const HogInstallScreen = ({ store }: HogInstallScreenProps) => {
  // A started install keeps its plan, so a remount shows its progress rather than the offer.
  const [{ hog, plan }] = useState(() => {
    const started = store.hogInstall;
    return started
      ? { hog: null, plan: started.plan }
      : hogMachine.check(store.session.installDir);
  });

  useEffect(() => {
    // The run's readers take the hog found here rather than look again.
    if (hog) store.setFrameworkContext(HOG_FOUND_CONTEXT_KEY, toHogFound(hog));
    if (!plan) store.setHogInstallDone();
  }, [hog, plan, store]);

  if (!plan) return null;
  return <Offer plan={plan} store={store} />;
};

const Offer = ({
  plan,
  store,
}: {
  plan: HogInstallPlan;
  store: WizardStore;
}) => {
  const visible = useScreenVisible();
  const install = useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.hogInstall,
  );
  const installing = install !== null && install.outcome === null;
  const result = install?.outcome ?? null;
  const shown = useRef(false);
  const answered = useRef(false);
  const quietSince = useRef(Date.now());

  useEffect(() => {
    quietSince.current = Date.now();
    if (!visible || shown.current || store.hogInstall) return;
    shown.current = true;
    analytics.wizardCapture('hog install offer shown', {
      method: plan.method,
    });
  }, [plan, store, visible]);

  const answer = (choice: Answer): void => {
    if (!visible || answered.current || store.hogInstall) return;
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

    store.startHogInstall(plan);
    void hogMachine.install(plan, store.session.installDir).then((done) => {
      analytics.wizardCapture('hog install finished', {
        method: plan.method,
        success: done.ok,
      });
      store.setFrameworkContext(
        HOG_FOUND_CONTEXT_KEY,
        done.hog && toHogFound(done.hog),
      );
      store.setFrameworkContext(
        HOG_OFFER_CONTEXT_KEY,
        done.ok ? HogOfferAnswer.Installed : HogOfferAnswer.Failed,
      );
      store.finishHogInstall(done);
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
  result: HogInstallOutcome;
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
