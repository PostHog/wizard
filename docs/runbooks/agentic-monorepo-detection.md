# Agentic monorepo detection

## Why it exists

Static detection reads manifests. In a monorepo it can tell which projects are
apps, but not which one is the main app, and it can miss an app whose framework
it does not recognize. Agentic detection ranks the projects so a run with
nobody to ask still works in the right one.

## What it does

- An agent scans the repo and returns a report: every project with its path,
  its framework, whether that maps to a supported target, whether it already
  has PostHog, and exactly one flagged `recommended` (the main user-facing app:
  frontend or mobile over servers, libraries and tooling).
- The report is written as traits of source `agentic`, through the detection
  report adapter. The recommended project gets `mainApp: yes`.
- The project selection reads those traits: the main app starts selected, and
  the shared picker marks it.
- The scan gets two attempts, 60s then 90s
  (`AGENTIC_DETECTION_FIRST_ATTEMPT_TIMEOUT_MS`,
  `AGENTIC_DETECTION_RETRY_TIMEOUT_MS`). If both error or time out, the
  selection opens on static detection alone.

## When it runs

- For a program whose `rankWith` names `agentic`, once per run.
- In the TUI, when the project picker opens: the picker shows "Finding the main
  app..." while it waits.
- In a headless or `--ci` run, where there is a choice to make. A `--ci` run
  also ranks when several projects are eligible and no model source has ranked
  them. The run then takes the main app the ranking names.
- Never when the caller names the project with `--project`.

## Where it lives

- Detector: `detectProjectsWithAgent` in `src/services/detection/agentic.ts`.
- Integration targets: `detectIntegrationProjects` in
  `src/services/detection/project-scope.ts`.
- Caller: `pickProject` in `src/programs/program-runner/run-program.ts`.
- Decisions judges the same repo beside the scan. The comparison is logged as
  `[decisions] projects ... mode=<compare|traits>` and sent as
  `decisions project detection compared`.
