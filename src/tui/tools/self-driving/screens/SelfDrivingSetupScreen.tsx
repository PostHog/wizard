/**
 * The Self-driving setup: reads the app's quick setup plan, asks what it
 * needs, then applies it in one call. Which part shows comes from
 * `setupStep`, so a re-read plan (after an admin approves AI use, or GitHub
 * is connected) moves the screen on by itself.
 */

import { Box, Text } from '@tui/ink';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import type { WizardStore } from '@tui/store';
import { Colors, Icons } from '@tui/styles';
import { LoadingBox, PickerMenu } from '@tui/primitives/index';
import { ApiError, type Credentials } from '@shared/api';
import {
  AUTOMATIC_PRS_EXPLAINER,
  AUTOMATIC_PRS_NOT_PERMITTED,
  AUTOMATIC_PRS_SCOPE,
  AutomaticPrChoice,
  GITHUB_POLL_SCOPE,
  NO_ANSWERS,
  SETUP_UNAVAILABLE,
  aiConsentOutro,
  alreadySetUpOutro,
  appliedOutro,
  missingRequiredScopes,
  missingScopesOutro,
  noRepositoryOutro,
  setupErrorOutro,
  PRICING_NOTE,
  SELF_DRIVING_STEP_KEYS,
  aiConsentUrl,
  answersForPlan,
  applyQuickSetup,
  automaticPrOptions,
  billingUrl,
  buildApplyBody,
  captureApplied,
  captureFailed,
  capturePlan,
  captureStep,
  fetchQuickSetupPlan,
  findProjectDoubt,
  pickedSuggestionIds,
  setupStep,
  sourceLabels,
  suggestionOptions,
  wrongProjectOutro,
  type ProjectDoubt,
  type QuickSetupPlan,
  type SelfDrivingStepKey,
  type SetupAnswers,
} from '@tools';
import { openTrackedLink } from '@utils/links';
import { getIntegrationAuthorizeUrl } from '@utils/urls';
import { SelfDrivingGitHubScreen } from './SelfDrivingGitHubScreen.js';

const RECHECK_INTERVAL_MS = 5000;

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; plan: QuickSetupPlan }
  | { kind: 'error'; message: string };

type ProjectCheck =
  | { kind: 'checking' }
  | { kind: 'ok' }
  | { kind: 'doubt'; doubt: ProjectDoubt };

type Apply =
  | { kind: 'idle' }
  | { kind: 'applying' }
  | { kind: 'error'; message: string };

const errorMessage = (error: unknown): string =>
  error instanceof ApiError && error.statusCode === 401
    ? 'Your PostHog session has expired. Run the wizard again to sign in.'
    : error instanceof Error
    ? error.message
    : String(error);

export const SelfDrivingSetupScreen = ({ store }: { store: WizardStore }) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  const credentials = store.session.credentials;
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [project, setProject] = useState<ProjectCheck>({ kind: 'checking' });
  const [answers, setAnswers] = useState<SetupAnswers>(NO_ANSWERS);
  const [apply, setApply] = useState<Apply>({ kind: 'idle' });
  const abort = useRef(new AbortController());

  useEffect(() => () => abort.current.abort(), []);

  const readPlan = useCallback(
    async (held: Credentials, quiet: boolean): Promise<void> => {
      if (!quiet) setLoad({ kind: 'loading' });
      try {
        const plan = await fetchQuickSetupPlan(held, abort.current.signal);
        if (abort.current.signal.aborted) return;
        // Quiet reads repeat every few seconds, so only the others are reported.
        if (!quiet) capturePlan(plan);
        setAnswers((given) => answersForPlan(given, plan));
        setLoad({ kind: 'ready', plan });
      } catch (error) {
        if (abort.current.signal.aborted) return;
        // A failed re-check keeps the screen as it was and tries again on the next tick.
        if (quiet) return;
        captureFailed(
          'plan',
          error instanceof ApiError ? error.statusCode : undefined,
        );
        setLoad({ kind: 'error', message: errorMessage(error) });
      }
    },
    [],
  );

  const startSetup = useCallback(
    (held: Credentials): void => {
      setProject({ kind: 'ok' });
      captureStep(SELF_DRIVING_STEP_KEYS.checkAccess, 'in_progress');
      void readPlan(held, false);
    },
    [readPlan],
  );

  // Runs before the first plan read, so a project picked by mistake is left alone.
  useEffect(() => {
    if (!credentials) return;
    const missing = missingRequiredScopes(credentials.missingScopes);
    if (missing.length > 0) {
      store.setOutroData(missingScopesOutro(missing));
      return;
    }
    void findProjectDoubt(
      store.session.installDir,
      credentials.projectApiKey,
    ).then((doubt) => {
      if (abort.current.signal.aborted) return;
      if (!doubt) return startSetup(credentials);
      captureStep(SELF_DRIVING_STEP_KEYS.confirmProject, 'in_progress');
      setProject({ kind: 'doubt', doubt });
    });
  }, [credentials !== null]);

  const answered: SetupAnswers = {
    ...answers,
    githubAppInstalled: store.githubConnected === true,
  };
  const step = load.kind === 'ready' ? setupStep(load.plan, answered) : null;

  useEffect(() => {
    if (step === 'unavailable') {
      store.setOutroData(setupErrorOutro(SETUP_UNAVAILABLE));
    }
    if (
      step === 'github' &&
      credentials?.missingScopes?.includes(GITHUB_POLL_SCOPE)
    ) {
      store.setOutroData(missingScopesOutro([GITHUB_POLL_SCOPE]));
    }
  }, [step, credentials, store]);

  // Steps that wait on something outside the terminal re-read the plan until it changes.
  useEffect(() => {
    if (!credentials) return;
    if (step !== 'ai-consent' && step !== 'github-no-repository') return;
    const timer = setInterval(
      () => void readPlan(credentials, true),
      RECHECK_INTERVAL_MS,
    );
    return () => clearInterval(timer);
  }, [step, credentials, readPlan]);

  // An install the poll just saw: read the plan again to see whether a repository came with it.
  const githubConnected = store.githubConnected === true;
  const githubStepShown = useRef(false);
  useEffect(() => {
    if (step === 'github' && !githubStepShown.current) {
      githubStepShown.current = true;
      captureStep(SELF_DRIVING_STEP_KEYS.connectGithub, 'in_progress');
    }
  }, [step]);
  useEffect(() => {
    if (githubConnected && credentials && githubStepShown.current) {
      void readPlan(credentials, false);
    }
  }, [githubConnected]);

  const completedSteps = useRef(new Set<SelfDrivingStepKey>());
  useEffect(() => {
    if (load.kind !== 'ready' || !credentials) return;
    const { plan } = load;
    const completeOnce = (key: SelfDrivingStepKey): void => {
      if (completedSteps.current.has(key)) return;
      completedSteps.current.add(key);
      captureStep(key, 'completed');
    };
    if (plan.ai_data_processing_approved) {
      completeOnce(SELF_DRIVING_STEP_KEYS.checkAccess);
    }
    if (githubStepShown.current && plan.github_repository !== 'missing') {
      completeOnce(SELF_DRIVING_STEP_KEYS.connectGithub);
    }
    if (plan.completed) {
      store.setOutroData(alreadySetUpOutro(credentials));
    }
  }, [load, credentials, store]);

  const runApply = useCallback(
    async (held: Credentials, plan: QuickSetupPlan, given: SetupAnswers) => {
      const body = buildApplyBody(given);
      setApply({ kind: 'applying' });
      try {
        const state = await applyQuickSetup(held, body, abort.current.signal);
        if (abort.current.signal.aborted) return;
        captureApplied(body, state);
        captureStep(SELF_DRIVING_STEP_KEYS.enableSignalSources, 'completed');
        captureStep(SELF_DRIVING_STEP_KEYS.configureScouts, 'completed');
        store.setOutroData(appliedOutro(held, plan, given, state));
      } catch (error) {
        if (abort.current.signal.aborted) return;
        captureFailed(
          'apply',
          error instanceof ApiError ? error.statusCode : undefined,
        );
        setApply({ kind: 'error', message: errorMessage(error) });
      }
    },
    [store],
  );

  useEffect(() => {
    if (step !== 'apply' || apply.kind !== 'idle') return;
    if (load.kind !== 'ready' || !credentials) return;
    void runApply(credentials, load.plan, answered);
  }, [step, apply.kind]);

  if (credentials && project.kind === 'doubt') {
    return (
      <ConfirmProjectStep
        projectName={store.session.apiProject?.name}
        doubt={project.doubt}
        onContinue={() => {
          captureStep(SELF_DRIVING_STEP_KEYS.confirmProject, 'completed');
          startSetup(credentials);
        }}
        onExit={() => store.setOutroData(wrongProjectOutro())}
      />
    );
  }

  if (!credentials || load.kind === 'loading') {
    return <LoadingBox message="Reading your Self-driving setup..." />;
  }

  if (load.kind === 'error') {
    return (
      <ErrorPrompt
        title="Could not read your Self-driving setup"
        message={load.message}
        onRetry={() => void readPlan(credentials, false)}
        onExit={() => store.setOutroData(setupErrorOutro(load.message))}
      />
    );
  }

  const { plan } = load;
  const { appHost } = credentials.host;
  const { projectId } = credentials;

  switch (step) {
    case 'already-set-up':
    case null:
      return <LoadingBox message="Opening your inbox link..." />;

    case 'unavailable':
      return <LoadingBox message="Finishing..." />;

    case 'ai-consent':
      return (
        <AiConsentStep
          url={aiConsentUrl(appHost, projectId)}
          onExit={() => store.setOutroData(aiConsentOutro())}
        />
      );

    case 'github':
      return <SelfDrivingGitHubScreen store={store} />;

    case 'github-no-repository':
      return (
        <NoRepositoryStep
          url={getIntegrationAuthorizeUrl(appHost, projectId, 'github')}
          onExit={() => store.setOutroData(noRepositoryOutro())}
        />
      );

    case 'automatic-prs':
      return (
        <AutomaticPrsStep
          plan={plan}
          projectName={store.session.apiProject?.name}
          billingLink={billingUrl(appHost)}
          permitted={!credentials.missingScopes?.includes(AUTOMATIC_PRS_SCOPE)}
          onChoose={(on) => {
            captureStep(SELF_DRIVING_STEP_KEYS.chooseAutomaticPrs, 'completed');
            setAnswers((given) => ({ ...given, automaticImplementation: on }));
          }}
        />
      );

    case 'suggestions':
      return (
        <SuggestionsStep
          plan={plan}
          onChoose={(ids) => {
            captureStep(SELF_DRIVING_STEP_KEYS.chooseSuggestions, 'completed');
            setAnswers((given) => ({ ...given, suggestionIds: ids }));
          }}
        />
      );

    case 'apply':
      if (apply.kind === 'error') {
        return (
          <ErrorPrompt
            title="Could not turn on Self-driving"
            message={apply.message}
            // A refused or half-saved apply changes the plan, so the same request could fail for good.
            onRetry={() => {
              setApply({ kind: 'idle' });
              void readPlan(credentials, false);
            }}
            onExit={() => store.setOutroData(setupErrorOutro(apply.message))}
          />
        );
      }
      return <LoadingBox message="Turning on Self-driving..." />;
  }
};

const ConfirmProjectStep = ({
  projectName,
  doubt,
  onContinue,
  onExit,
}: {
  projectName: string | undefined;
  doubt: ProjectDoubt;
  onContinue: () => void;
  onExit: () => void;
}) => (
  <Box flexDirection="column">
    <Text bold color={'yellow'}>
      {Icons.warning}{' '}
      {doubt.kind === 'mismatch'
        ? 'This repo may use a different PostHog project'
        : 'Check that this is the right PostHog project'}
    </Text>
    <Box marginTop={1}>
      <Text>
        You signed in to {projectName ?? 'a project'}, but{' '}
        {doubt.kind === 'mismatch'
          ? `the project token in ${doubt.file} belongs to another project.`
          : 'the wizard could not read enough of this repo to check that it uses that project.'}
      </Text>
    </Box>
    <Box marginTop={1}>
      <PickerMenu
        options={[
          { label: 'Stop and choose another project', value: 'exit' },
          {
            label: `Set up ${projectName ?? 'this project'} anyway`,
            value: 'continue',
          },
        ]}
        onSelect={(value) => (value === 'continue' ? onContinue() : onExit())}
      />
    </Box>
  </Box>
);

const AiConsentStep = ({
  url,
  onExit,
}: {
  url: string;
  onExit: () => void;
}) => (
  <Box flexDirection="column">
    <Text bold color={'yellow'}>
      {Icons.warning} AI data processing is not approved for your organization
    </Text>
    <Box marginTop={1} flexDirection="column">
      <Text>
        Self-driving uses AI to read your project&apos;s data. An organization
        admin needs to approve AI data processing in the organization settings.
      </Text>
      <Box marginTop={1}>
        <Text dimColor>
          Settings: <Text color="cyan">{url}</Text>
        </Text>
      </Box>
    </Box>
    <Box marginTop={1}>
      <LoadingBox message="Waiting for approval. This continues once it is on." />
    </Box>
    <Box marginTop={1}>
      <PickerMenu
        options={[
          { label: 'Open organization settings', value: 'open' },
          { label: 'Exit', value: 'exit' },
        ]}
        onSelect={(value) => {
          if (value === 'open') openTrackedLink(url, 'self-driving-ai-consent');
          else onExit();
        }}
      />
    </Box>
  </Box>
);

const NoRepositoryStep = ({
  url,
  onExit,
}: {
  url: string;
  onExit: () => void;
}) => (
  <Box flexDirection="column">
    <Text bold color={Colors.accent}>
      Give the GitHub App access to a repository
    </Text>
    <Box marginTop={1} flexDirection="column">
      <Text>
        The PostHog GitHub App is installed, but it can see no repository. Grant
        it the repositories you want Self-driving to work with.
      </Text>
      <Box marginTop={1}>
        <Text dimColor>
          GitHub App: <Text color="cyan">{url}</Text>
        </Text>
      </Box>
    </Box>
    <Box marginTop={1}>
      <LoadingBox message="Waiting for repository access..." />
    </Box>
    <Box marginTop={1}>
      <PickerMenu
        options={[
          { label: 'Open GitHub App settings', value: 'open' },
          { label: 'Exit', value: 'exit' },
        ]}
        onSelect={(value) => {
          if (value === 'open') {
            openTrackedLink(url, 'self-driving-github-repositories');
          } else onExit();
        }}
      />
    </Box>
  </Box>
);

const SetupSummary = ({ plan }: { plan: QuickSetupPlan }) => (
  <Box flexDirection="column">
    <Text>Setup will turn on:</Text>
    <Box paddingLeft={2} flexDirection="column">
      {plan.sources.length > 0 && (
        <Text>
          {Icons.bullet} Signal sources: {sourceLabels(plan).join(', ')}
        </Text>
      )}
      {plan.scouts.length > 0 && (
        <Text>
          {Icons.bullet} Scouts:{' '}
          {plan.scouts.map((scout) => scout.display_name).join(', ')}
        </Text>
      )}
      {!plan.billing_pause_detail && (
        <Text>{Icons.bullet} A first report, started right away</Text>
      )}
    </Box>
  </Box>
);

const BillingNotice = ({ detail, link }: { detail: string; link: string }) => (
  <Box flexDirection="column" marginTop={1}>
    <Text color={'yellow'}>
      {Icons.warning} {detail}
    </Text>
    <Text dimColor>
      Billing: <Text color="cyan">{link}</Text>
    </Text>
  </Box>
);

const AutomaticPrsStep = ({
  plan,
  projectName,
  billingLink,
  permitted,
  onChoose,
}: {
  plan: QuickSetupPlan;
  projectName: string | undefined;
  billingLink: string;
  permitted: boolean;
  onChoose: (on: boolean) => void;
}) => (
  <Box flexDirection="column">
    <Text bold color={Colors.accent}>
      Set up PostHog Self-driving{projectName ? ` in ${projectName}` : ''}
    </Text>
    <Box marginTop={1}>
      <SetupSummary plan={plan} />
    </Box>
    {plan.billing_pause_detail && (
      <BillingNotice detail={plan.billing_pause_detail} link={billingLink} />
    )}
    <Box marginTop={1} flexDirection="column">
      <Text>{AUTOMATIC_PRS_EXPLAINER}</Text>
      <Text dimColor>{PRICING_NOTE}</Text>
      {!permitted && (
        <Text color={'yellow'}>
          {Icons.warning} {AUTOMATIC_PRS_NOT_PERMITTED}
        </Text>
      )}
    </Box>
    <Box marginTop={1}>
      <PickerMenu
        message="Open draft PRs automatically?"
        options={automaticPrOptions(permitted)}
        onSelect={(value) => {
          const choice = Array.isArray(value) ? value[0] : value;
          onChoose(choice === AutomaticPrChoice.On);
        }}
      />
    </Box>
  </Box>
);

const SuggestionsStep = ({
  plan,
  onChoose,
}: {
  plan: QuickSetupPlan;
  onChoose: (ids: string[]) => void;
}) => (
  <Box flexDirection="column">
    <Text bold color={Colors.accent}>
      Suggested scouts for this project
    </Text>
    <Box marginTop={1}>
      <Text>
        These are based on what PostHog sees in your project. Pick any to turn
        on with the rest.
      </Text>
    </Box>
    <Box marginTop={1}>
      <PickerMenu
        mode="multi"
        options={suggestionOptions(plan.suggestions)}
        onSelect={(value) =>
          onChoose(pickedSuggestionIds(Array.isArray(value) ? value : [value]))
        }
      />
    </Box>
  </Box>
);

const ErrorPrompt = ({
  title,
  message,
  onRetry,
  onExit,
}: {
  title: string;
  message: string;
  onRetry: () => void;
  onExit: () => void;
}) => (
  <Box flexDirection="column">
    <Text bold color={Colors.error}>
      {Icons.squareFilled} {title}
    </Text>
    <Box marginTop={1}>
      <Text>{message}</Text>
    </Box>
    <Box marginTop={1}>
      <PickerMenu
        options={[
          { label: 'Try again', value: 'retry' },
          { label: 'Exit', value: 'exit' },
        ]}
        onSelect={(value) => (value === 'retry' ? onRetry() : onExit())}
      />
    </Box>
  </Box>
);
