# Agentic project detection

## What it is

An agent scans the repo and returns a report: every project with its path, its
framework, the caller's target it matches, and whether it already has PostHog.
The caller passes the targets to classify into.

## When it runs

- For source-map upload, which classifies each project into an upload variant
  with its own targets (`detectSourceMapsProjects`).
- Never for the project picker. The picker ranks with Decisions, which names the
  main app from one request after login.

## Limits

- The scan gets two attempts, 60s then 90s
  (`AGENTIC_DETECTION_FIRST_ATTEMPT_TIMEOUT_MS`,
  `AGENTIC_DETECTION_RETRY_TIMEOUT_MS`).
- Each manifest it reads is one or more model requests, so its time grows with
  the number of projects. Keep it off any screen a person waits on.

## Where it lives

- Detector: `detectProjectsWithAgent` in `src/services/detection/agentic.ts`.
- Caller: `detectSourceMapsProjects` in
  `src/programs/error-tracking-upload-source-maps/detect-agentic.ts`.
- Decisions judges the same repo beside the scan. The comparison is logged as
  `[decisions] projects ... mode=<compare|traits>` and sent as
  `decisions project detection compared`.
