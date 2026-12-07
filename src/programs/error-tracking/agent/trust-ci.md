---
type: trust-ci
flow: error-tracking
label: Let CI upload without a key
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
Anywhere else, or when no workflow runs hog, report `not needed` and say why.

Run only the commands this task names, as written here. hog exits with a
non-zero code while it waits for a person, so read its JSON output, not the
exit code.

## Make sure hog is there

The project context says whether hog is installed and how to run it.

- **Installed.** Run it as the project context says: `hog` or
  `~/.local/bin/hog`.
- **Installed before this run, but not where this shell finds it.** Call
  `install_hog`. It puts that hog on the PATH without installing it again.
- **The person declined it, or an install failed, before this run.** Don't
  offer it again. Hand the report the follow-up below and stop.
- **Not installed, and never offered.** Ask once with `wizard_ask`, `single`:
  say that hog, the PostHog command line, lets this repository's CI upload
  without an API key, and that installing it runs PostHog's install script,
  which puts it in `~/.local/bin`. Options: "Install hog" (`install`) and "Not
  now" (`skip`). On `install`, call `install_hog`. On any other answer, hand
  the report the follow-up below and stop.

`install_hog` returns JSON. On `"status": "installed"` or
`"already_installed"`, run hog as `hog` from then on. On `"declined"` or
`"failed"`, hand the report the follow-up below, with the `reason` when there
is one, and stop. Never install hog any other way.

## Log hog in

1. Run `hog auth login --region us -o json` when the PostHog app URL in the
   project context is on us.posthog.com, `--region eu` for eu.posthog.com, and
   `hog auth login --host <PostHog app URL> -o json` for any other. hog can't
   open a browser from here, so it returns `"status": "pending"` with a `url`
   and a `code`.
2. Ask once with `wizard_ask`, `single`: say that hog needs the person to log
   in once so it can ask PostHog to trust this repository's CI, then give the
   `url` to open, the `code` to check, and the project to pick, this run's
   project ID. Options: "I approved it" (`done`) and "Skip" (`skip`).
3. On `done`, run `hog auth login --wait -o json`. On any other answer, or when
   the login doesn't end approved, hand the report the follow-up below and
   stop.

## Ask PostHog to trust the repository

1. Run `hog ci setup -o json --scope error_tracking:write`.
2. `"status": "input_required"` lists `presets`. Pick the one that matches when
   the workflow's upload job runs, usually pushes to the default branch, and
   run the command again with its `option` filled in the way its `example`
   shows, such as `--preset branch_push=main`. Never pick a preset that lets
   more runs get a token than the job needs.
3. `"status": "pending"` means someone has to approve the request in PostHog.
   Show the `url` once with `wizard_ask`, `single`, with one option, "OK"
   (`ok`). When `canApprove` is true, say the person can approve it at that
   link. When it is false, say an organization admin has to, and name the
   `approverNames` when there are any. Don't wait for the approval.
4. `"status": "approved"` means nothing is left to do.
5. When the result's `snippet` shows settings the workflow lacks, such as
   `id-token: write` permissions on GitHub Actions or an `id_tokens` entry on
   GitLab, add them to the workflow `wire-ci` changed, and change nothing else.
   Don't edit `posthog.json`: another task writes it.

## The follow-up

When you stop early, the report tells the person to run
`hog ci setup --scope error_tracking:write` in the repository once hog is
installed and logged in, and says why it was left to them.

## How you know you succeeded

Your handoff names the CI provider, the request's status, its approval link and
who can approve it. When you stopped early, it says why and carries the
follow-up for the report.
