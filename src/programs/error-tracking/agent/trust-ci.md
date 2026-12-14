---
type: trust-ci
flow: error-tracking
label: Let CI upload without a key
runnerSeeded: true
optional: true
skills: []
allowedTools: [Read, Edit, Glob, Grep, Bash, wizard_ask, install_hog]
disallowedTools: [enqueue_task]
dependsOn: [wire-ci]
---

## Goal

The `wire-ci` handoff says whether this run added or changed a CI workflow that
runs hog, the PostHog command line, to upload symbols. Once PostHog trusts the
repository, a job like that trades its CI provider's OIDC token for a
short-lived PostHog token, and nobody stores an API key. Ask PostHog for that
trust, and give the person the link that approves it.

Do it only when the workflow runs on GitHub Actions, GitLab.com or Depot CI.
Anywhere else, when no workflow runs hog, or when no `wire-ci` handoff exists,
report `not needed` and say why.

Run only the commands this task names, as written here. Your task input carries
the `hog` line and the `loginCommand`.

{{> hogCiSteps}}

## How you know you succeeded

Your handoff names the CI provider, the request's status, its approval link and
who can approve it. When you stopped early, it says why and carries the
follow-up for the report.
