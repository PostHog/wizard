# Shared

Library code every surface may import: constants, the API and host types, error codes, fetch retry, the skill menu, the secret vault, health checks and the utilities under `utils/`. Nothing here depends on the host layer, the agent, the programs, the TUI, headless or the CLI.

Shared also holds process-global state, one copy per process for every layer
that imports it:

- `@utils/debug`: the log file: `POSTHOG_WIZARD_LOG_FILE` in a dev build, or the
  default, and the CLI's `--log-file` through `configureLogFile`.
- `@utils/analytics`: the `analytics` client.
- `@utils/cleanup`: the cleanup list that runs before exit (`registerCleanup`).
- `@shared/oauth-session`: the process's one OAuth login session: its
  credentials and their rotation (`configureOAuthSession`). Runs in one process
  may follow each other but not overlap.
- `@shared/auth-session-state`: whether the token endpoint refused the grant
  (`markGrantRevoked`, `isGrantRevoked`).
- `@shared/local-dev`: the resolved local-dev targets (`initLocalDev`).
- `@shared/context-mill-version`: the context-mill release the run is pinned to
  (`initContextMillVersion`); unset follows the latest.
- `@shared/fetch-retry`: the skills origin that last worked, which the next
  fetch tries first.
- `@shared/telemetry-opt-out`: whether the run sends PostHog no analytics,
  exceptions, feature flag requests or run state (`setTelemetryOptOut`), from
  `--no-telemetry`, `POSTHOG_WIZARD_NO_TELEMETRY` or `DO_NOT_TRACK`.
- `@shared/launcher`: the program that started the run in its own process, such
  as hog (`setLauncher`), and `wizardCommand()`, the command text that tells a
  person to run the Wizard.
- `@shared/coding-agent`: `detectCodingAgent()`, whether a coding agent runs the
  Wizard, copied from hog's detection so both tools agree.
- `@shared/command-line`: the arguments the run parses (`setCommandLine`),
  which are not `process.argv` when another program runs the Wizard in its
  own process.

## Signatures

Import by path: `@shared/<module>` for the singles and `@utils/<module>` for `src/shared/utils`. There is no barrel; a shared library loads what a caller names and nothing else.

Modules callers reach most:

- `@shared/constants`: integrations, harnesses, sequences, URLs and `getSkillsBaseUrl()`.
- `@shared/errors`: `ErrorCodes`, `WizardError`, `emitWizardError`, `classifyRunFailure`, `classifyAuthFailure`, the catalog.
- `@shared/api`: `Credentials`, `ApiUser`, `ApiProject`.
- `@shared/host-resolution`: `HostResolution`, the immutable snapshot of where the wizard talks to.
- `@shared/fetch-retry`: `fetchWithRetry(url, { fetchImpl?, sleepImpl?, maxAttempts? })`, one retry and failover policy for every critical-path fetch.
- `@shared/skill-menu`: `fetchSkillMenu(skillsBaseUrl, retryOpts?)` returns the parsed `SkillMenu` or `null`; `prepareSkillMenu`, `SkillEntry`, `CliEntry`. Each entry of a fetched menu carries its `family`: the key of the category the menu lists it under, with `/` as `-`, so an entry under `integration/install` is in the family `integration-install`.
- `@shared/skill-resolution`: `resolveSkill(entries, name, matchKeys)` returns the menu skill a name stands for in one run. A menu id is that skill. Any other name is a skill family, an entry's `family`. A `key:value` tag is a match key: it says which projects a skill is written for, and the run supplies its values as `MatchKeys`. Among a family's skills, one whose match key disagrees with the run's value is dropped, one with no `framework` key is dropped, and the rest rank by keys that agree, then the `default` tag, then menu order. A key the run has no value for never disagrees. A run with no `framework` value resolves no family. A trait family is one whose skills declare match keys but never `framework`, such as `sdk-posthog-node` on `posthogSdks`: it needs no `framework` value. `resolveTraitSkills(entries, matchKeys)` returns one skill for each trait family the run has a value for; the orchestrator and non-read-only linear sequences install each under `.claude/skills/` and point prompts at it.
- `@shared/skill-composition`: `completeSkillFromPack(skillDir, packDir, product, boundaryDir)` completes a step skill written once for every framework from that framework's pack. The pack's `variant.json` lists its rules file and each product's pages. Those files are copied into the skill's `references/`, and in `SKILL.md` `{framework_name}` becomes the pack's name while the `{framework_docs}` and `{framework_rules}` lines become the lines that list them. `composeStepSkill(stepFiles, packFiles, product)` is the same on files in memory. Both throw when the pack cannot complete the skill, and both refuse a pack page whose path has a part that is not a plain name or that does not end in `.md`: the install scan reads lowercase extensions and skips dotfiles, so such a page would reach a task unscanned. A `variant.json` with no `rules` reads as one with none. `completeSkillFromPack` checks every target before its first write and throws, writing nothing, when a file would leave `boundaryDir` or pass through a link below it: a folder on the way that is a link, or a file that is one. It does not scan what it writes; the caller scans the `SKILL.md` it rewrites. It takes every file in the skill's folder as the skill's own, so the caller completes a skill in a folder that holds nothing else. `skillFolder(skillsRoot, id, boundaryDir)` is the folder of skill `id` under `skillsRoot`. It refuses an `id` that is not one plain name, since the id comes from the menu, and it reaches `skillsRoot` through no link below `boundaryDir`.
- `@shared/skill-install`: `downloadSkill(entry, installDir, options?)` and
  `installSkillById(skillId, installDir, skillsBaseUrl, options?)` install a
  skill into a project; `InstallSkillResult`, `isSkillInstallCommand`. Each
  install extracts and scans in a fresh sibling staging folder and replaces
  the target folder only after the scan passes, refusing an existing unmarked
  folder unless `ownsSkillsRoot` is set. A target that stays locked is kept
  when this process installed it from the same URL. An entry whose id is not
  one plain name is refused before a folder is made. `WIZARD_MARKER` is the
  file every installed skill folder carries.
- `@shared/ask-policy`: `shouldDisableAsk(flags)` and `LONGER_ASK_TIMEOUT_MS`,
  when `wizard_ask` may reach a human and how long an errand question waits.
- `@shared/secret-vault`: the session-scoped vault the tools resolve secret references through.
- `@shared/health-checks`: `evaluateWizardReadiness`, `checkAllExternalServices` and the gateway and skills-origin endpoint checks.
- `@shared/mcp-clients/install`: detect the supported MCP clients, and add,
  remove or check the PostHog MCP server and plugin in each, one result per
  client. The TUI's MCP screen and the `mcp` tools share it.
- `@shared/oauth-scopes`: `withScopeAdditions(base, additions)` and the scope
  additions more than one layer asks for, such as
  `CONNECT_SLACK_SCOPE_ADDITIONS`.
- `@shared/oauth-tokens`: `refreshAccessToken`, `missingOAuthScopes`,
  `parseOAuthScopes`, `getOAuthClientId` and `OAuthTokenResponseSchema`.
- `@shared/wizard-flags`: `loadWizardFlags()` and `WizardFlagSnapshot`, the
  wizard's feature flags and payloads from one evaluation.
- `@shared/api-key-login`: `resolveApiKeyProject(apiKey, options)`, the host,
  project and user a personal API key logs in to.
- `@shared/ci-gateway`: `readCiGatewayCredential(region)`, the gateway token a
  dev or test `--ci` run reads from `WIZARD_CI_GATEWAY_TOKEN_FILE`, then clears
  from the environment.
- `@shared/decisions`: `classifyContext(context, options)`, one call to the gateway's decision model (`/v1/systemone`) on the run token. A failure comes back as `stopReason: 'error'` and never throws. Decisions detection and the agent's scan triage both call it.
- `@shared/console-log`: `consoleLog`, the glyph printer console commands and
  headless's log lines print through, its `ConsoleLog` shape, and
  `printAbortOutro`, the abort presenter for a run that prints.
- `@utils/debug`: `logToFile`, `initLogFile`, `getLogFilePath`,
  `configureLogFile` and `formatLogLine`, the line format `logToFile` writes.
- `@utils/analytics`: the `analytics` client (`wizardCapture`, `captureException`, `setTag`, `flush`, `shutdown`).
  `@utils/flush-analytics`: `flushAnalytics()`, a flush that never fails the caller.
- `@utils/telemetry`: `withProgress(step, fn)` tags analytics with the current step and runs `fn`.
- `@utils/atomic-write`: `writeFileAtomic`, the write to use for any file in the user's project. It refuses a destination that is a link or other non-regular file and never follows a link at its temp name.
- `@utils/package-manager`, `@utils/env-scan`, `@utils/bounded-fs`, `@utils/atomic-ledger`, `@utils/semver`, `@utils/urls`, `@utils/links`.

Callback convention: a shared helper that needs to show something takes a sink or returns data. It never looks the UI up, and no shared module holds a sink.

```ts
import { resolveApiKeyProject } from '@shared/api-key-login';

// The caller's own printer: a warning shows wherever that caller shows it.
await resolveApiKeyProject(apiKey, { onWarning: (line) => log.warn(line) });
```

A diagnostic with no caller to show it goes to the log file (`logToFile`).

## Skills

`@shared/skill-menu` and `@shared/skill-install`, listed above, fetch and
install [context-mill](https://github.com/PostHog/context-mill) skills.
[`skill-install.ts`](skill-install.ts) has the details.

## Intent

Shared exists so the agent, programs, TUI, headless and CLI code can use one implementation of the things they all need without importing each other. A helper belongs here when it needs no surface-specific dependency and would otherwise be copied. Module state belongs here only when the whole process shares one copy of it, as in the list above.

## Architecture

Shared imports `src/env.ts` and itself, and nothing else. It compiles as its own
tsconfig project, [`tsconfig.json`](tsconfig.json), which references only
[`src/tsconfig.json`](../tsconfig.json), the project that holds `env.ts`. An
upward import, such as `@host/*`, fails `pnpm typecheck` with TS6307, and a
relative import out of `src/shared` fails ESLint.

Ending a run isn't shared's job. `startHostExit`, `wizardAbort`,
`registerShutdown` and the `AbortPresenter` type live in the host layer,
`@host/wizard-abort`, which shared can't import. They follow the callback
convention too. `wizardAbort(host, options)` shows its outro through the
presenter its caller passes, then hands its code to the host's exit.
