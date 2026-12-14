/** The TUI answers runProgram's run steps with its flow: a run waits on the screens before it. */
import type { ApiUser } from '@shared/api';
import { HostResolution } from '@shared/host-resolution';
import { WizardReadiness } from '@shared/health-checks/readiness';
import { RunOutcome } from '@programs';
import { WizardStore } from '../store';
import type { ProjectSelection } from '@programs/types';
import {
  pickerInitialValue,
  pickerOptions,
} from '../screens/ProjectPickerScreen';
import { tuiWorkflow } from '../workflow';

const approvedUser = {
  organization: { is_ai_data_processing_approved: true },
} as ApiUser;

/** The host settles the intro and the health check before it calls runProgram. */
function loggedIn(store: WizardStore): void {
  store.completeSetup();
  store.setReadinessResult({
    decision: WizardReadiness.Yes,
    health: {} as never,
    reasons: [],
  });
  store.sessions.setLogin({
    posthog: {
      accessToken: 'pha_test',
      projectApiKey: 'phc_test',
      projectId: 1,
      host: HostResolution.fromRegion('us'),
    },
    project: null,
    apiUser: approvedUser,
  });
}

const settles = async (work: Promise<unknown>): Promise<boolean> => {
  let done = false;
  void work.then(() => {
    done = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  return done;
};

describe('tuiWorkflow', () => {
  it('holds the source-maps run until the shared project picker and the hog install offer settle', async () => {
    const store = new WizardStore('error-tracking-upload-source-maps');
    loggedIn(store);
    store.showProjectPicker({
      repoType: 'monorepo',
      projects: [],
      selectedProjectPath: '.',
      isDiscoveryComplete: true,
    });
    const run = tuiWorkflow(
      store,
      'error-tracking-upload-source-maps',
    ).confirmStep(
      {
        kind: 'run',
        stepId: 'run',
        programId: 'error-tracking-upload-source-maps',
      },
      { signal: new AbortController().signal },
    );
    expect(await settles(run)).toBe(false);

    store.confirmProjectPick('apps/web');

    expect(await settles(run)).toBe(false);

    store.setHogInstallDone();

    await expect(run).resolves.toBe(true);
  });

  it('skips a composed run whose step is hidden, and completes one that ran', async () => {
    const store = new WizardStore('self-driving');
    loggedIn(store);
    const workflow = tuiWorkflow(store, 'self-driving');
    const step = {
      kind: 'run' as const,
      stepId: 'integrate-run',
      programId: 'posthog-integration',
    };
    // The user chose not to integrate first.
    store.setIntegrate(false);
    await expect(
      workflow.confirmStep(step, { signal: new AbortController().signal }),
    ).resolves.toBe(false);

    // A failed composed run keeps its tasks for the outro and the stream.
    workflow.finishStep?.(step, { outcome: RunOutcome.Failed } as never);
    expect(store.completedRuns).toEqual([]);
    workflow.finishStep?.(step, { outcome: RunOutcome.Success } as never);
    expect(store.completedRuns).toEqual(['integrate-run']);
    // The program's own run step follows its phase instead.
    workflow.finishStep?.(
      { ...step, stepId: 'run', programId: 'self-driving' },
      { outcome: RunOutcome.Success } as never,
    );
    expect(store.completedRuns).toEqual(['integrate-run']);
  });

  it('stops the run at a blocking outage, which the health-check screen shows', async () => {
    const store = new WizardStore('metrics');
    const readiness = {
      decision: WizardReadiness.No,
      health: {} as never,
      reasons: ['PostHog is down'],
    };
    await expect(
      tuiWorkflow(store, 'metrics').confirmStep(
        {
          kind: 'service-outage',
          programId: 'metrics',
          installDir: '/project',
          readiness,
        },
        { signal: new AbortController().signal },
      ),
    ).resolves.toBe(false);
    expect(store.session.readinessResult).toBe(readiness);
  });

  it('holds the project selection step on the project picker until the person picks, then holds the run behind it', async () => {
    const store = new WizardStore('posthog-integration');
    loggedIn(store);
    const projectSelection: ProjectSelection = {
      repoType: 'monorepo',
      isDiscoveryComplete: true,
      selectedProjectPath: 'apps/web',
      projects: [
        { path: 'apps/web', eligible: true, isMainApp: false },
        { path: 'apps/api', eligible: true, isMainApp: false },
      ],
    };
    const selectProject = vi.fn();
    const signal = new AbortController().signal;
    const host = tuiWorkflow(store, 'posthog-integration');

    const step = host.confirmStep(
      {
        kind: 'project-selection',
        programId: 'posthog-integration',
        installDir: '/repo',
        projectSelection,
        selectProject,
      },
      { signal },
    );
    expect(await settles(step)).toBe(false);
    // The list shows at once, on the selection the run built.
    expect(store.projectSelection).toEqual({
      selection: projectSelection,
      confirmedProjectPath: null,
    });
    expect(store.currentScreen).toBe('project-picker');

    store.confirmProjectPick('apps/api');
    expect(await step).toBe(true);
    expect(selectProject).toHaveBeenCalledWith('apps/api');
    expect(
      pickerOptions(
        projectSelection.projects,
        projectSelection.selectedProjectPath,
      )[0].value,
    ).toBe('apps/web');
  });
});

it('lists a project left out on a guess below the eligible ones, still pickable, and locks only the rest', () => {
  const options = pickerOptions(
    [
      {
        path: 'apps/marketing',
        eligible: false,
        pickable: true,
        exclusionLabel: 'needs PostHog installed first',
        isMainApp: false,
      },
      {
        path: '.',
        eligible: false,
        exclusionLabel: 'workspace root',
        isMainApp: false,
      },
      { path: 'apps/web', eligible: true, isMainApp: false },
    ],
    // The run started in a project the rule rejects, so the list starts on one it accepts.
    'apps/marketing',
  );
  expect(options.map((option) => [option.value, option.disabled])).toEqual([
    ['apps/web', false],
    ['apps/marketing', false],
    ['.', true],
  ]);
});

it('lists the folder the run started in first and pickable, whatever its reason, and starts the cursor on the default', () => {
  const projects: ProjectSelection['projects'] = [
    {
      path: '.',
      eligible: false,
      isRunProject: true,
      exclusionReason: 'workspace-root',
      exclusionLabel: 'workspace root',
      isMainApp: false,
    },
    {
      path: 'packages/ui',
      eligible: false,
      pickable: true,
      exclusionLabel: 'library',
      isMainApp: false,
    },
    {
      path: 'legacy',
      eligible: false,
      exclusionLabel: 'unsupported framework',
      isMainApp: false,
    },
    { path: 'apps/web', eligible: true, isMainApp: false },
  ];
  const options = pickerOptions(projects, 'apps/web');
  expect(options.map((option) => [option.value, option.disabled])).toEqual([
    ['.', false],
    ['apps/web', false],
    ['packages/ui', false],
    ['legacy', true],
  ]);
  expect(options[0].hint).toContain('where you started');
  // Enter keeps the default, not the first row.
  expect(pickerInitialValue(projects, 'apps/web')).toBe('apps/web');
  // A default the rule rejects gives way to a project it accepts.
  expect(pickerInitialValue(projects, '.')).toBe('apps/web');
});
