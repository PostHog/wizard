hog exits with a non-zero code while it waits for a person, so read its JSON
output, not the exit code. When `wizard_ask` is unavailable, go to the
follow-up.

**Make sure hog is there.** The `hog` line says whether hog, the PostHog
command line, is installed and how to run it.

- **Installed.** Run it as that line says: `hog` or `~/.local/bin/hog`.
- **Installed, but not where this shell finds it.** Call `install_hog`. It puts
  that hog on the PATH without installing it again.
- **Not installed.** Ask once with `wizard_ask`, `single`: say that hog lets
  this repository's CI upload without an API key, and that installing it runs
  PostHog's install script, which puts it in `~/.local/bin`. Options: "Install
  hog" (`install`) and "Not now" (`skip`). On `install`, call `install_hog`. On
  any other answer, go to the follow-up.

`install_hog` returns JSON. On `"status": "installed"` or
`"already_installed"`, run hog as `hog` from then on. On `"failed"`, go to the
follow-up with its `reason`. Never install hog any other way.

**Log hog in.**

1. Run the `loginCommand`. hog can't open a browser from here, so it returns
   `"status": "pending"` with a `url` and a `code`.
2. Ask once with `wizard_ask`, `single`: say that hog needs the person to log
   in once so it can ask PostHog to trust this repository's CI, then give the
   `url` to open, the `code` to check, and the project to pick, this run's
   project ID. Options: "I approved it" (`done`) and "Skip" (`skip`).
3. On `done`, run `hog auth login --wait -o json`. On any other answer, or when
   the login doesn't end approved, go to the follow-up.

**Ask PostHog to trust the repository.**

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
   `approverNames` when there are any. Don't wait for the approval, and put the
   link in the report.
4. `"status": "approved"` means nothing is left to do.
5. When the result's `snippet` shows settings the workflow lacks, such as
   `id-token: write` permissions on GitHub Actions or an `id_tokens` entry on
   GitLab, add them to the workflow that runs hog, and change nothing else.
   `posthog.json` follows the rule about recording the project for hog.

**The follow-up.** When you stop early, the report tells the person to run
`hog ci setup --scope error_tracking:write` in the repository once hog is
installed and logged in, and says why it was left to them.
