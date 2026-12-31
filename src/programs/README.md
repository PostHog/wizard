# Programs

A program is an agent run: one thing the wizard does for a user with an agent,
such as adding PostHog or setting up error tracking. Each program is a
`ProgramConfig`: the detection it runs before the flow starts, the agent run it
performs, and its settings. The screens the TUI walks for it live in the TUI. A
command that runs no agent, such as `mcp add` or `doctor`, is a tool, in
[`src/tools`](../tools/README.md); no program imports it.

The program layer has three parts, which import in one direction: the program
contract ([`program-contract`](program-contract/index.ts)), the
[services](../services/README.md) and the programs.
[`program-runner`](program-runner/run-program.ts) runs them: `runProgram`, the
registry, detection lookup, the run's input and outcome types, and login.

To run a program from code, call `runProgram`. The
[developer interfaces](../../docs/developer-interfaces.md) cover it.

## One folder per program

Each program lives in `src/programs/<id>/`, and its `index.ts` is the only
entry. It exports the program's `ProgramConfig` as `config`, and the detectors
and keys the TUI and the CLI use. An entry that registers several programs, such
as `audit`, exports them as `configs`, a readonly array, instead. The TUI, the
CLI and the registry import it as `@programs/<id>`, and no program folder's
source imports another program's folder. A program folder has no other
`index.ts`, since `@programs/<id>/<dir>` would reach it.

Adding a program touches its own folders and a few lines outside them. Its own
folders:

- **`src/programs/<id>/`.** The `index.ts` entry, the program's code and its
  tests in `<id>/__tests__`. Its `tsconfig.json`, copied from a sibling
  unchanged, makes the folder one project, tests included. It references only
  [`tsconfig.core.json`](tsconfig.core.json), the shared program code, so a
  program can't compile another program's files. An optional `test/e2e.json` is
  the program's e2e test definition, which the harness finds by its `program`
  field.
- **`src/tui/programs/<id>/`.** The flow, the LearnCard deck, the screens and
  their commits, entered through its `index` module. It has its own
  `tsconfig.json` too, copied the same way from a sibling. It references only
  [`src/tui/tsconfig.core.json`](../tui/tsconfig.core.json), the TUI core. A
  program with no TUI folder runs the generic skill flow and deck.

The lines outside them:

- **Registry.** The program's import and its entry in `PROGRAM_REGISTRY`, in
  [`program-registry.ts`](program-runner/program-registry.ts), and
  `{ "path": "<id>" }` in `references` in [`tsconfig.json`](tsconfig.json).
- **TUI registry.** Its import and spread in
  [`src/tui/programs/index.ts`](../tui/programs/index.ts), and
  `{ "path": "programs/<id>" }` in `references` in
  [`src/tui/tsconfig.json`](../tui/tsconfig.json), when it has a TUI folder.
- **Intro.** Its id in `INTRO_ENTRIES`, in
  [`intro-menu.ts`](../tui/programs/posthog-integration/intro-menu.ts), only
  when the intro hands off to it.
- **Owners.** Both folders in [`CODEOWNERS`](../../.github/CODEOWNERS), and the
  [ownership table](../../README.md#wizard-ownership) that mirrors it, when a
  team owns the program.
- **Command.** A command file in `src/cli/commands/`, and a `.use(...)` line for
  it in `runCli`, in [`src/cli/index.ts`](../cli/index.ts), only when the
  program has a CLI command.

Then run `pnpm typecheck`, which is `tsc -b`. A folder with no `tsconfig.json`,
or one no `references` entry lists, fails at the registry's import with TS6307.
ESLint, in [`.eslintrc.cjs`](../../.eslintrc.cjs), covers what references can't:
a relative import stays in its layer's folder, and another layer's deep alias is
out.

What other code needs to know about a program is on its config and derived from
the registry:

- **CLI command.** `command` and `cliOptions` are what the program's command
  file builds its command from, usually with `nativeCommandFactory`.
- **OAuth scopes.** `oauthScopeAdditions` widen the base set its login asks for.
  `completionScopeOptional` lets a login without `event_definition:write`
  proceed, for a program that creates no event definitions.
- **Route.** `binding` sets the sequence, harness and model; without one the
  program runs on `DEFAULT_BINDING`.
- **Account owner.** `accountOwnerContext` adds the account owner from
  `POSTHOG_ACCOUNT_OWNER_NAME` and `POSTHOG_ACCOUNT_OWNER_EMAIL` to each
  orchestrator task's project context. Only a program whose report names a
  contact sets it.
- **Rollout gate.** `rolloutGate` names a feature flag that must be `'true'`.
  The runner reads it after login and fails the run before any agent starts when
  it is off.
- **PostHog tools.** `posthogTools` lists the only PostHog MCP tools the agent
  may call. The harness blocks every other call. `deniedPosthogTools` blocks
  single tools of a program that has no such list.

## What goes in and out of `runProgram`

- **In.** A `ProgramInput` with the caller's `SessionStore`, and options for the
  login, questions, progress and the workflow that answers the run's steps.
- **Out.** One `ProgramRunOutcome` at the end, and the run recorded in the
  store: detection, the login, readiness, progress, the outro or the failure.
- **Never in.** The UI. Each host builds its own store: the TUI's `WizardStore`
  sits on top of its session store, headless uses one as is, and an embedder
  builds its own with `new SessionStore(buildSession(...))`.

A program's `run` reads the `ProgramSession` and gets a runner context. It never
reaches the UI.

## Where things live

| What                                                                                        | Where                                                                                                                                                                |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One program's config, detection and prompt                                                  | Its own folder, such as [`metrics`](metrics/index.ts)                                                                                                                |
| One program's flow, deck and screens                                                        | `src/tui/programs/<id>/`, registered in [`src/tui/programs/index.ts`](../tui/programs/index.ts)                                                                      |
| One program's e2e test definition                                                           | Its folder's `test/e2e.json`, read by [`e2e-harness/profiles.ts`](../../e2e-harness/profiles.ts)                                                                     |
| One orchestrator program's task prompts and graph                                           | Its folder's `agent/<type>.md`; see [agent prompts](#agent-prompts)                                                                                                  |
| Code several programs share                                                                 | [`shared`](shared/skill-program.ts): program builders and [`program-scopes.ts`](shared/program-scopes.ts)                                                            |
| The list of every program                                                                   | [`program-registry.ts`](program-runner/program-registry.ts)                                                                                                          |
| Running one program, and its input and outcome                                              | [`run-program.ts`](program-runner/run-program.ts), [`detect-program.ts`](program-runner/detect-program.ts) and [`program-input.ts`](program-runner/program-input.ts) |
| Commands that pick a program by skill                                                       | [`dispatch-family.ts`](../cli/commands/dispatch-family.ts)                                                                                                           |
| The program contract: `ProgramConfig`, `ProgramSession`, `RunnerContext`, `FrameworkConfig` | [`program-contract`](program-contract/index.ts), its own project below the services                                                                                  |
| The session store, detection, frameworks, project discovery and tool catalog                | [`src/services`](../services/README.md)                                                                                                                              |

Other layers import runtime values from `@programs` and types from
`@programs/types`, which re-exports the program contract. `@programs` exports
`runProgram`, `ProgramAbort` (a decided stop a program throws instead of
exiting), `SessionStore` and `buildSession`, `storeInteraction` (questions held
in a store until a screen or an embedder answers), `resolveApiKeyLogin` (a login
from a personal API key) and `apiKeyCredentials` (a credentials provider that
makes one), `logIn`, `TASK_OUTCOMES_KEY`, the task stream, the registry lookups,
and the shared program code the hosts call. Program code may import `@env`,
`@shared/*`, `@utils/*`, `@agent`, `@agent/types`, the program contract,
`@programs/program-contract`, and the service entries, `@services/<service>`. A
program folder also imports the shared program code, by relative path, and only
the registry's entry files import every program. Every programs project extends
`tsconfig.no-tui.json`, which maps `@programs/*`. A program's project references
only the shared program code, so an import of a sibling program or the registry
fails with TS6307; see
[layer boundaries](../../.claude/skills/wizard-development/references/ARCHITECTURE.md#layer-boundaries).

## Programs and projects

A run is one `(program, project)` pair. `runProgram` takes the pair's project in
`input.project`, as a path from the workspace root. It discovers the repo,
points the session at that project's directory, and runs the program's own
detection there. Without `input.project` the pair's project is the one the run
started in, `session.runProject`; a run launched below that project, such as in
`apps/web/src`, moves up to it. `scopeToProject` stops the run on a path
discovery did not find, and on one whose real directory is outside the
workspace. The pair's skills resolve from its own project's traits: `matchKeys`
and `traitKeys` both read `getTraits(session)`, the session's run project. A
composed step runs in the same project, on its own copy of the session.

### The project a run works in

A program with `appliesTo` picks its project after login. Discovery always walks
from the workspace root, so the project selection lists every project in the
repo. `runProgram` builds the selection, and when the run can end on more than
one project in a repo that holds several apps, it asks the host through the
`project-selection` workflow step. A repo holds several apps when static
discovery finds a workspace, when a model source calls it a monorepo or names a
main app other than the run project, or when two of those projects sit side by
side, neither inside the other. A single app is one project, whatever manifests
sit below it.

Every program states its rules through the program contract
([`program-step.ts`](program-contract/program-step.ts)):

| Hook                       | What it says                                                                                                                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `appliesTo(traits)`        | Whether the program applies to a project, from its settled traits. Without it the program picks no project.                                                                                                                                                   |
| `exclusion(traits)`        | Why a project is left out: a kebab-case `reason`, the `label` a picker row shows, `blocking` when the program cannot run there, and `guess` when the reason rests on a guess. Without an answer the shared reasons apply: `workspace-root`, `not-applicable`. |
| `defaultProject(eligible)` | The project a run ends on when it cannot stay where it started. Without it: the main app a source named, else the first app in the list's order.                                                                                                              |
| `rankWith`                 | The model sources that rank the projects: `decisions`, or none.                                                                                                                                                                                               |

A project is `eligible` when the program's rule accepts it. A project that is
not eligible stays `pickable` in two cases: the run started in it, or its reason
is a `guess`. Neither holds for a folder that only holds the apps, or for a
`blocking` exclusion. The folder the run started in is marked `isRunProject`,
and a person or a caller can always pick it: the picker keeps its row enabled. A
run with nobody to ask still ends there only when it is eligible or pickable,
and a pick the program cannot run in ends with that reason. What a project is
comes before the program's own reason: `tooling` and `library`, which come from
a package or folder name, and `not-checked` for a project detection did not
reach or one that has only a project marker such as an Nx `project.json`. All
three are guesses, and so is `needs-posthog`, because the scan reads a project's
own manifests only. Programs share their rules in
[`shared/project-exclusions.ts`](shared/project-exclusions.ts).

| Program                                              | Applies to                                         | Its own reasons                                 |
| ---------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------- |
| posthog-integration                                  | an app with a supported framework and no PostHog   | `has-posthog`, `unsupported-framework`          |
| error-tracking, feature-flags                        | an app with a framework the flow has a variant for | `unsupported-framework`, `unsupported-platform` |
| support, replay-vision                               | an app on a platform the product runs on           | `unsupported-framework`, `unsupported-platform` |
| error-tracking-upload-source-maps                    | an app that has PostHog or is getting it           | `needs-posthog`                                 |
| metrics                                              | an app                                             |                                                 |
| web-analytics-doctor                                 | an app with a web frontend and PostHog             | `no-web-frontend`, `needs-posthog`              |
| revenue-analytics                                    | a project with PostHog and a Stripe SDK            | `needs-stripe`, `needs-posthog`                 |
| ai-observability                                     | a project that calls an LLM API                    | `no-llm-calls`                                  |
| mcp-analytics                                        | a project that holds an MCP server                 | `no-mcp-server`                                 |
| transactional-email                                  | a project with an email provider                   | `no-email-provider`                             |
| migration                                            | a project with another analytics SDK               | `no-analytics-sdk`                              |
| audit family, agent-skill                            | a project with PostHog                             | `needs-posthog`                                 |
| warehouse-source, warehouse-destination, spend-audit | the whole repo: they pick no project               |                                                 |

The TUI shows the shared project picker
([`ProjectPickerScreen`](../tui/screens/ProjectPickerScreen.tsx)) after login in
every flow. The folder the run started in is the first row. The eligible
projects follow, the selected one ahead of the others, and the cursor starts on
it, so Enter keeps the default. The pickable ones follow with their reason, and
the rest stay listed, greyed, with theirs. A run with no screens asks nobody: it
takes `--project <path>`, a path from the workspace root, else the default. That
default keeps a run where it started when the project is eligible or pickable. A
run that started in a folder that only holds the apps ends on a project the rule
accepts: the program's `defaultProject`, the main app, else the first app in the
list's order. A program's `rankWith: ['decisions']` has Decisions rank the
projects after login, so the main app is marked and starts selected. A pick
other than the run project points the session at it and runs the program's
detection again there.

The project the run started in can be one the program cannot run in, such as a
workspace root with no framework of its own. While the selection offers another
project, what stops the run there waits for the pick: a failed detection, an
unmet prerequisite or a run that does not resolve. A run that moves resolves in
the picked project. A run that stays ends with the stop it had.

A host that shows the selection can read `pickLeavesRunProject` before login:
the selection does not offer the project the run started in, and it asks for a
pick or its default is another project. The TUI's integration and feature flags
intros then ask for no framework there.

### Discovery only

A caller that starts a run for someone else can ask for its discovery first: a
non-interactive run with `--discovery-only`. It does what a run does up to its
project selection, with the same login, flags and Decisions call, then stops. No
agent runs, no file changes, and no report or run state is sent. `runProgram`
takes `input.discoveryOnly` and returns the selection as `discovery` on its
outcome.

The host prints the discovery result as one line, `phw-discovery: <JSON>`, or
saves it with `--discovery-out <file>`. PostHog calls a project an app, so its
keys say app. Its `selection` lists the projects as `apps`, under the discovery
cap, the default first, each as PostHog reads an option plus `pickable`,
`exclusion_label` and `is_run_app`. It carries `default_app`, the project a run
works in when nobody picks, and `has_choice`, whether there is a choice to put
to a person. The project the run started in is always in the list, right after
the default. `selection` is null for a program that picks no project.
`ranked_by` names the model source that ranked the projects, `decisions` or
null. When the program ranks with Decisions and the call gets no answer, or its
flag switches Decisions off, the command builds the selection from the other
sources and `ranked_by` is null. When the gateway mint refused the ranking's
token, the command fails with the refusal's code: `PHW_GATEWAY_RUN_LIMIT` when
the account has used its Wizard runs, else `PHW_GATEWAY_MINT_REFUSED`. The log
has the mint's reason. `nothing_to_set_up` holds the reason and message when a
run with nobody to pick would find nothing to set up, and the command still
exits 0. The caller then starts the run with `--project <path>`.

### Nothing to set up

A run that finds no project it can work in ends with
`PHW_DETECT_NOTHING_TO_SET_UP` and a reason. It is an ending, not a failure: the
outcome is `aborted`, the failure's `detail.reason` holds the reason, and its
outro is of kind `nothing-to-set-up`.

- The runner raises it from the selection when the run can end on no project, or
  when the pick is left out for a `blocking` reason. A pick left out on a guess
  is the person's or the caller's to make, and the run goes on. A program no
  model source ranks for stops before login; the others stop after the pick. The
  reason is the one most of the repo's apps share, or `no-projects` for a repo
  with no manifest.
- A program raises it for its own stop by throwing
  `nothingToSetUp({ reason, label, help })` from `@programs/program-contract`.
- A detect step's `unsupported-platform`, `no-posthog-sdk`, `no-sdks` and
  `missing-stripe` kinds become the reasons `unsupported-platform`,
  `needs-posthog`, `no-sdks` and `needs-stripe`.
- When no project is found and discovery could not check the whole repo, the run
  fails with `PHW_DETECT_INCOMPLETE` instead.

Every host reports the ending under its own name: the `nothing_to_set_up` status
on `setup wizard finished`, a `nothing to set up` event with the reason, and
exit code 0. A run row that is open ends `completed`, and a run that started no
agent opens none. A headless run prints the `phw-error:` line with
`detail.reason`.

### Discovery data

Once the project is picked, the runner hands the discovery data to the task
stream, under discovery consent: the repo type, at most 25 projects with their
settled traits and what each source said, and the selection with its default,
the picked project and who picked it. Under the cap the picked project goes
first, then the eligible ones. It rides the discovery report
(`POST wizard/discovery/`), which is the one place it is sent. A failed send
never fails a run.

## Agent prompts

An orchestrator program keeps one prompt per task in `agent/<type>.md`. The body
is the job to be done, and the skills the frontmatter names carry the
implementation detail. The frontmatter also declares the task graph: `dependsOn`
names the task types a task runs after, `sink` marks the task that runs last,
`optional` a task whose failure never fails the run, `runnerSeeded` a task only
the program's `seedTasks` queues, and `skipWhen` the project traits that drop
the task, such as `skipWhen: [callsLlmApi:no]`. Read
[the task metadata](../agent/runner/sequence/README.md#task-metadata) for every
field.

The program's `agent-prompts.ts` imports each file as text, and the config's
`agentPrompts` loads that module on first use. The build inlines the files with
tsdown's `.md` loader, tests load them through a Vitest plugin, and a run from
source loads them through a Node hook,
[`markdown-loader.no-jest.mjs`](../../scripts/markdown-loader.no-jest.mjs).

The orchestrator reads these prompts, and a program that runs the orchestrator
must bundle them. A folder with a `seed: true` prompt keeps its planner. A
folder without one, such as posthog-integration's, is queued from the graph its
frontmatter declares, and the program's `excludedTaskTypes` and `seedTasks` and
each task's `skipWhen` decide which tasks a run leaves out or adds. A local
context-mill (`--local-context-mill`) and a release pinned with
`--context-mill-version` serve the skills, never the prompts.

Four checks hold the prompts in place:

- [`agent-prompts.test.ts`](__tests__/agent-prompts.test.ts) fails when a file
  in `agent/` isn't imported, when a prompt's frontmatter is missing or has a
  flag that is neither `true` nor `false`, or when a `skipWhen` condition names
  a trait the registry does not hold.
- [`flow-graphs.test.ts`](../agent/runner/sequence/orchestrator/__tests__/flow-graphs.test.ts)
  fails when a `dependsOn` names a task outside the folder, when a folder has no
  single sink or cannot be ordered, or when a `skills` entry is missing from the
  recorded menu.
- `pnpm test:warlock`, which every build runs, scans each `agent/` folder as a
  fetched skill is scanned.
- `pnpm test:smoke`, which every build also runs, fails when the bundle holds a
  name that must not ship. The prompts are in the bundle, so it reads them too.

`pnpm visual-dags` draws every program's graph from its frontmatter.

### Subagent prompts

A linear program that hands audit checks to subagents defines that subagent in
`subagents/<type>.md`, in the same format, and binds it with `subagentPrompt`.
The frontmatter's `allowedTools` grants `audit_resolve_checks`, and the body is
the subagent's system prompt: its role, its limits and how it reports. The skill
keeps what each check looks for and how to judge it. The audits share
[`checks.md`](audit/subagents/checks.md); see
[the Pi harness](../agent/runner/harness/pi/README.md) for how a dispatch ends.

## Session store and task streams

The session store and the task stream that pushes it to PostHog are services.
See
[session store and task streams](../services/README.md#session-store-and-task-streams).

## Login

[`login.ts`](program-runner/login.ts) logs in once per store. The root README
covers [scopes](../../README.md#required-api-key-scopes), the
[OAuth app scope ceiling](../../README.md#oauth-app-scope-ceiling), and
[what happens without an account](../../README.md#no-posthog-account-yet).

## Add a program

Follow the
[adding-skill-program](../../.claude/skills/adding-skill-program/SKILL.md)
skill. A framework integration uses
[adding-framework-support](../../.claude/skills/adding-framework-support/SKILL.md)
instead.
