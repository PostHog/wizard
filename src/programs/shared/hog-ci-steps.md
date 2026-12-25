hog exits with a non-zero code while it waits for a person, so read its JSON
output, not the exit code. When `wizard_ask` is unavailable, go to the
follow-up.

**Make sure hog is there.** The `hog` line says whether hog, the PostHog
command line, is installed and where.

- **Installed at a path.** Run hog by that absolute path. The commands below
  start with `hog`: put the path in its place, as in
  `/path/to/hog auth login --region us -o json`. Your shell refuses hog run any
  other way.
- **Otherwise,** call `install_hog`. The Wizard asks the person itself before
  it installs anything, so don't ask first. On `"status": "installed"` or
  `"already_installed"`, run hog by the `path` it returns. On any other status,
  go to the follow-up.

Never install hog any other way.

**Log hog in.**

1. Read the closest `posthog.json`, in the project directory or a parent
   folder up to the repository root. hog's login writes the host and project
   the person picks to that file, or creates one in the project directory.
   When the file names a different `host` or `projectId` than this run's,
   don't log in: go to the follow-up, and say the file names another project.
2. Run the `loginCommand`, with hog's path in place of `hog`. hog can't open
   a browser from here, so it returns `"status": "pending"` with a `url` and a
   `code`.
3. Ask once with `wizard_ask`, `single`: say that hog needs the person to log
   in once so it can ask PostHog to trust this repository's CI, then give the
   `url` to open, the `code` to check, and the project to pick, this run's
   project ID. Options: "I approved it" (`done`) and "Skip" (`skip`).
4. On `done`, run `hog auth login --wait -o json`. On any other answer, or when
   the login doesn't end approved, go to the follow-up. When the login names
   another project than this run's, go to the follow-up and say which project
   the person picked.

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
   GitLab, add them to the one job that runs the hog upload, never to the
   whole workflow, and change nothing else.
   `posthog.json` follows the rule about recording the project for hog.

**The follow-up.** When you stop early, the report says why and tells the
person what is left: on a machine without hog, "Set up PostHog with
https://posthog.com/install.sh", then `hog ci setup --scope
error_tracking:write` in the repository once hog is logged in.
