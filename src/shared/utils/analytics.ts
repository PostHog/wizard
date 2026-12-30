import { PostHog } from 'posthog-node';
import {
  ANALYTICS_HOST_URL,
  ANALYTICS_POSTHOG_PUBLIC_PROJECT_WRITE_KEY,
  ANALYTICS_TEAM_TAG,
  WIZARD_FLAG_KEYS,
} from '@shared/constants';
import {
  reportableDiscoveredFeatures,
  reportableDetections,
  type RunPhase,
  type DiscoveryConsent,
} from '@shared/run-state';
import type { DiscoveredFeature } from '@shared/discovered-feature';
import type { Integration } from '@shared/constants';
import type { ApiUser } from '@shared/api';
import { v4 as uuidv4 } from 'uuid';
import { IS_PRODUCTION_BUILD, RUN_SURFACE, TASK_ID, TASK_RUN_ID } from '@env';
import {
  codingAgentForAnalytics,
  detectCodingAgent,
} from '@shared/coding-agent';
import { VERSION } from '@shared/version';
import { WizardError } from '@shared/errors';
import { logToFile } from './debug';
import { applyCiFlagOverrides } from './ci-flag-overrides';
import { telemetryOptedOut } from '@shared/telemetry-opt-out';
import { commandWord, optionNames } from '@shared/command-line';
import { ownsProcess } from '@shared/process-owner';

/**
 * The invocation, reduced to flag-safe strings: the command word ('default'
 * for the bare flow) and the sorted option NAMES. Each is a name the Wizard
 * declares, so option values, which carry paths, emails and keys, never leave
 * the machine.
 */
export function invocationProperties(): { command: string; cli_flags: string } {
  return {
    command: commandWord() ?? 'default',
    cli_flags: optionNames().join(','),
  };
}

/** The session facts analytics reports on every capture. */
export type SessionFacts = {
  integration: Integration | null;
  skillId: string | null;
  detectedFrameworkLabel: string | null;
  typescript: boolean;
  credentials: { projectId: number } | null;
  discoveredFeatures: DiscoveredFeature[];
  discoveryConsent: DiscoveryConsent;
  runPhase: RunPhase;
  posthogSdkDetected: boolean;
  mcpServerCandidates: readonly string[];
};

/**
 * Extract a standard property bag from the current session.
 * Used by store-level analytics and available for ad-hoc captures.
 */
export function sessionProperties(
  session: SessionFacts,
): Record<string, unknown> {
  // reportableDiscoveredFeatures() owns the consent decision; this file
  // never needs to know what `discoveryConsent` means, only that the result
  // might be absent. An absent key is unambiguous, while an empty array
  // would read as "we looked and found nothing" instead of "not reported".
  const discoveredFeatures = reportableDiscoveredFeatures(session);
  const detections = reportableDetections(session);

  return {
    integration: session.integration,
    // Discriminates a family leaf: `command` is the first positional, so every
    // `wizard audit <leaf>` reports the same `audit`.
    skill_id: session.skillId,
    detected_framework: session.detectedFrameworkLabel,
    typescript: session.typescript,
    project_id: session.credentials?.projectId,
    ...(discoveredFeatures !== undefined
      ? { discovered_features: discoveredFeatures }
      : {}),
    scan_consent: session.discoveryConsent,
    run_phase: session.runPhase,
    ...(detections
      ? {
          posthog_sdk_detected: detections.posthogSdkDetected,
          mcp_server_detected: detections.mcpServerDetected,
          mcp_server_candidate_count: detections.mcpServerCandidateCount,
        }
      : {}),
  };
}

export function groupsFromUser(
  user: ApiUser | null,
  host: string,
): Record<string, string> {
  const groups: Record<string, string> = { instance: host };
  if (!user) return groups;

  const organizationId = user.organization?.id;
  if (organizationId) groups.organization = organizationId;

  const customerId = user.organization?.customer_id;
  if (customerId) groups.customer = customerId;

  const projectUuid = user.team?.uuid;
  if (projectUuid) groups.project = projectUuid;

  return groups;
}

const WIZARD_FLAGS: ReadonlySet<string> = new Set(WIZARD_FLAG_KEYS);

// Widen back to the SDK's shape — a filter on `true` never matches `'true'`.
function flagResponseValue(value: string): string | boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

/** Where a program run is: `setup` is logged in with no agent started yet. */
export type RunStage = 'before_login' | 'login' | 'setup' | 'run';

export class Analytics {
  private client: PostHog;
  private programTags: Readonly<Record<string, string>> = {};
  private tags: Record<string, string | boolean | number | null | undefined> =
    {};
  private distinctId?: string;
  private anonymousId: string;
  private _runId: string;
  private sessionId: string | null = null;
  private appName = 'wizard';
  private activeFlags: Record<string, string> | null = null;
  private activeFlagPayloads: Record<string, unknown> = {};
  private groups: Record<string, string> = {};
  private personProperties: Record<string, string> = {};
  private terminalEventSent = false;
  private runStage: RunStage | undefined;

  constructor() {
    this.client = new PostHog(ANALYTICS_POSTHOG_PUBLIC_PROJECT_WRITE_KEY, {
      host: ANALYTICS_HOST_URL,
      flushAt: 1,
      flushInterval: 0,
      // Only the Wizard's own process: under `run(args)`, the host's uncaught errors are not the Wizard's to report.
      enableExceptionAutocapture: ownsProcess(),
      beforeSend: (event) => {
        if (!event) return event;
        // Also drops what the SDK captures itself: exposures and autocaptured exceptions.
        if (telemetryOptedOut()) return null;
        if (Object.keys(this.groups).length > 0) {
          const existingGroups =
            event.properties?.$groups &&
            typeof event.properties.$groups === 'object' &&
            !Array.isArray(event.properties.$groups)
              ? (event.properties.$groups as Record<string, string>)
              : {};
          event.properties = {
            ...(event.properties ?? {}),
            $groups: { ...this.groups, ...existingGroups },
          };
        }
        // Autocaptured exceptions arrive with a random uuid and
        // `options.process_person_profile: false` — reattach the run's identity
        // and tags so they land on the same person as everything else.
        if (event.event === '$exception') {
          event.distinctId = this.distinctId ?? this.anonymousId;
          if (event.options) {
            delete event.options.process_person_profile;
          }
          const { $process_person_profile, ...properties } =
            event.properties ?? {};
          void $process_person_profile;
          event.properties = {
            ...this.tags,
            ...this.programTags,
            ...properties,
          };
        }
        // The SDK captures this one itself, bypassing capture(), so tags merge here.
        if (event.event === '$feature_flag_called') {
          event.properties = {
            ...this.tags,
            ...this.programTags,
            ...(event.properties ?? {}),
          };
        }
        return event;
      },
    });

    // In posthog-node v6, unhandled delivery failures log to console.warn,
    // which corrupts the Ink TUI and headless output. Route them to the log file.
    this.client.on('error', (error) => {
      logToFile('[analytics] delivery error:', error);
    });

    this.tags = { $app_name: this.appName };
    // Tag every run with its build type so prod / dev / ci / headless segment
    // cleanly in analytics. tsdown inlines IS_PRODUCTION_BUILD to `true` in
    // published builds and `false` for dev/tsx/test runs. Non-interactive runs
    // upgrade this in runWizardCI: dev `--ci` runs to 'ci', published headless
    // runs to 'headless'.
    this.tags.build = IS_PRODUCTION_BUILD ? 'prod' : 'dev';

    this.tags.run_surface = RUN_SURFACE;
    this.tags.calling_agent = codingAgentForAnalytics(
      detectCodingAgent().agent,
    );

    // The build this run came from. Already sent as a flag-evaluation person
    // property; tagging it makes every event attributable to a release, so a
    // regression can be bounded to the versions that carry it.
    this.tags.version = VERSION;

    this.tags.os = process.platform;
    this.tags.arch = process.arch;

    // Cloud runs only: the task run that owns the sandbox. Without these the
    // wizard's events and the run that launched it are two unrelated streams,
    // since run_id above is minted per process and never leaves the wizard.
    // Left unset for local runs so the properties stay absent rather than null.
    if (TASK_RUN_ID) this.tags.task_run_id = TASK_RUN_ID;
    if (TASK_ID) this.tags.task_id = TASK_ID;

    this.anonymousId = uuidv4();

    // One id per process = one id per wizard run, registered in the tag bag
    // so it rides on every capture, exception, and autocaptured exception
    // (all of which merge `this.tags`). Lets you separate two runs by the
    // same logged-in user, who otherwise share one distinct id. Distinct
    // from `anonymousId`, the pre-login *person* id that gets aliased onto
    // the real user at login. `$session_id` is intentionally not set here —
    // it stays null until OAuth completes (see identifyUser).
    this._runId = uuidv4();
    this.tags.run_id = this._runId;

    this.distinctId = undefined;
  }

  /** Per-process run id, tagged on every event and gateway trace. */
  get runId(): string {
    return this._runId;
  }

  /** Build type for this run ('prod' | 'dev' | 'ci' | 'headless') — the same value tagged on every analytics event. */
  get build(): string {
    return String(this.tags.build ?? 'dev');
  }

  /**
   * Associate the run with the logged-in user, once per id. Identifies them
   * (email, name) and records those person properties so events carry them and
   * feature flags can target the individual user — without the email here the
   * wizard only sends `$app_name`, so email-targeted flags never match. Opens
   * the analytics session on first login, then aliases the run's anonymous id
   * onto the identified person so pre-login events merge in.
   */
  identifyUser(user: ApiUser) {
    const distinctId = user.distinct_id;
    if (this.distinctId === distinctId || distinctId === this.anonymousId) {
      return;
    }
    this.distinctId = distinctId;
    // Open the analytics session on first login. Null until here, so
    // pre-OAuth events carry only `run_id`; from now on every event also
    // carries `$session_id` and PostHog groups the authenticated run into a
    // native Session. Stored in the tag bag so it rides on every subsequent
    // capture and exception.
    if (!this.sessionId) {
      this.sessionId = uuidv4();
      this.tags.$session_id = this.sessionId;
    }
    const props: Record<string, string> = {};
    if (user.email) props.email = user.email;
    const name = [user.first_name, user.last_name]
      .filter(Boolean)
      .join(' ')
      .trim();
    if (name) props.name = name;
    this.personProperties = props;
    // Under the opt-out, PostHog records no person.
    if (!telemetryOptedOut()) {
      this.client.identify({ distinctId, properties: { $set: props } });
      this.client.alias({
        distinctId,
        alias: this.anonymousId,
      });
    }
    // The flag snapshot is per identity. Anything evaluated before login (the
    // intro screen reads the tools-menu flag) was anonymous — drop it so the
    // next read re-evaluates as this user.
    this.activeFlags = null;
    this.activeFlagPayloads = {};
  }

  /** Person properties sent with flag evaluation: app name plus the user's. */
  private flagPersonProperties(): Record<string, string> {
    // Environment facts flag conditions can scope on — evaluation-time only,
    // never persisted onto the person. `version` gates an experiment to
    // releases that implement it (a condition on a property older builds
    // don't send silently never matches them); `run_surface`/`build` scope
    // by invocation surface; `command`/`cli_flags` by subcommand; `os`/
    // `node_major` by platform.
    return {
      $app_name: this.appName,
      version: VERSION,
      run_surface: RUN_SURFACE,
      build: String(this.tags.build ?? 'dev'),
      os: process.platform,
      node_major: process.versions.node.split('.')[0],
      ...invocationProperties(),
      ...this.personProperties,
    };
  }

  setProgramTags(tags: Readonly<Record<string, string>> = {}) {
    this.programTags = tags;
  }

  setTag(key: string, value: string | boolean | number | null | undefined) {
    this.tags[key] = value;
  }

  /** The stage `setup wizard finished` reports; `undefined` for a command with no run. */
  setRunStage(stage: RunStage | undefined) {
    this.runStage = stage;
  }

  setGroups(groups: Record<string, string>) {
    this.groups = groups;
  }

  captureException(error: Error, properties: Record<string, unknown> = {}) {
    if (telemetryOptedOut()) return;
    const code =
      (error instanceof WizardError && error.code) ||
      (typeof properties.error_code === 'string' ? properties.error_code : '');
    this.client.captureException(error, {
      distinctId: this.distinctId ?? this.anonymousId,
      properties: {
        team: ANALYTICS_TEAM_TAG,
        // One issue per error code: the stack's install path and chunk hash otherwise split it per route and release.
        ...(code ? { $exception_fingerprint: `wizard_${code}` } : {}),
        ...this.tags,
        ...this.programTags,
        ...properties,
      },
    });
  }

  capture(eventName: string, properties?: Record<string, unknown>) {
    if (telemetryOptedOut()) return;
    this.client.capture({
      distinctId: this.distinctId ?? this.anonymousId,
      event: eventName,
      properties: {
        ...this.tags,
        ...this.programTags,
        ...this.wizardFlagFeatureProperties(),
        ...properties,
      },
    });
  }

  groupIdentify(
    groupType: string,
    groupKey: string,
    properties: Record<string, unknown>,
  ) {
    if (telemetryOptedOut()) return;
    this.client.groupIdentify({ groupType, groupKey, properties });
  }

  // Built from the resolved map, not the SDK snapshot: a CI-forced variant must own its events.
  private wizardFlagFeatureProperties(): Record<string, unknown> {
    if (this.activeFlags === null) return {};
    const props: Record<string, unknown> = {};
    const active: string[] = [];
    for (const [key, value] of Object.entries(this.activeFlags)) {
      if (!WIZARD_FLAGS.has(key)) continue;
      const resolved = flagResponseValue(value);
      props[`$feature/${key}`] = resolved;
      if (resolved !== false) active.push(key);
    }
    if (active.length > 0) props.$active_feature_flags = active.sort();
    return props;
  }

  /**
   * Capture a wizard-specific event. Automatically prepends "wizard: " to the event name.
   * All new wizard analytics should use this method instead of capture() directly.
   */
  wizardCapture(eventName: string, properties?: Record<string, unknown>): void {
    this.capture(`wizard: ${eventName}`, properties);
  }

  /**
   * Flush pending events without firing the "setup wizard finished" terminal
   * event. Use this from CLI error paths that exit before any wizard run
   * starts — `shutdown()` would inflate the run count with a "finished" event
   * for a parse error that never actually ran the wizard.
   */
  async flush(): Promise<void> {
    await this.client.shutdown();
  }

  /**
   * Evaluate all feature flags for the current user at the start of a run.
   * Result is cached; subsequent calls in the same run return the same map.
   * Returns flag key -> string value (booleans become 'true'/'false').
   */
  // Only a getFlag read records an exposure; the bulk response records none.
  async getAllFlagsForWizard(): Promise<Record<string, string>> {
    if (this.activeFlags !== null) {
      return this.activeFlags;
    }
    const out: Record<string, string> = {};
    const payloads: Record<string, unknown> = {};
    // Opted out: no flag request, so every flag reads as its default.
    if (!telemetryOptedOut()) {
      await this.fetchWizardFlags(out, payloads);
    }
    // Outside the fetch guard on purpose: a malformed CI override must fail
    // the run loudly, and a valid one applies even when the fetch failed —
    // CI routing stays deterministic either way.
    const merged = applyCiFlagOverrides(out, payloads);
    this.activeFlags = merged.flags;
    this.activeFlagPayloads = merged.payloads;
    logToFile('[flags] evaluated', this.activeFlags);
    return this.activeFlags;
  }

  private async fetchWizardFlags(
    out: Record<string, string>,
    payloads: Record<string, unknown>,
  ): Promise<void> {
    try {
      const distinctId = this.distinctId ?? this.anonymousId;
      logToFile('[flags] evaluating as', {
        distinctId,
        identified: this.distinctId !== undefined,
        personProperties: this.flagPersonProperties(),
      });
      const evaluation = await this.client.evaluateFlags(distinctId, {
        personProperties: this.flagPersonProperties(),
        flagKeys: [...WIZARD_FLAG_KEYS],
      });
      for (const key of WIZARD_FLAG_KEYS) {
        const value = evaluation.getFlag(key);
        if (value === undefined) continue;
        out[key] = String(value);
        const payload = evaluation.getFlagPayload(key);
        if (payload !== undefined) payloads[key] = payload;
      }
    } catch (error) {
      logToFile('Failed to get all feature flags:', error);
      this.captureException(
        error instanceof Error ? error : new Error(String(error)),
        { step: 'get_all_flags' },
      );
    }
  }

  getCachedWizardFlags(): Readonly<Record<string, string>> | null {
    return this.activeFlags;
  }

  /** Flag payloads from the same snapshot; empty until the flags are fetched. */
  getWizardFlagPayloads(): Record<string, unknown> {
    return this.activeFlagPayloads;
  }

  async shutdown(
    status: 'success' | 'error' | 'cancelled' | 'nothing_to_set_up',
  ) {
    if (Object.keys(this.tags).length === 0) {
      return;
    }

    // First status wins. The interrupt fallback in start-tui fires
    // shutdown('cancelled') on every TUI teardown; without this guard a run
    // that already reported 'success' would emit a second, contradicting
    // terminal event when the user dismisses the outro.
    if (this.terminalEventSent) {
      return;
    }
    this.terminalEventSent = true;

    if (telemetryOptedOut()) {
      await this.client.shutdown();
      return;
    }

    this.client.capture({
      distinctId: this.distinctId ?? this.anonymousId,
      event: 'setup wizard finished',
      properties: {
        // Flat for filtering; the nested `tags` snapshot stays for back-compat.
        ...this.tags,
        ...this.programTags,
        // The run's wizard flags, so an outcome can be split by flag variant.
        ...this.wizardFlagFeatureProperties(),
        run_id: this._runId,
        ...(this.sessionId ? { $session_id: this.sessionId } : {}),
        status,
        ...(this.runStage ? { stage: this.runStage } : {}),
        tags: { ...this.tags, ...this.programTags },
      },
    });

    await this.client.shutdown();
  }
}

export const analytics = new Analytics();
