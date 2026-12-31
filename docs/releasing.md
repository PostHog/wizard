# Releasing

The wizard and the [context mill](https://github.com/PostHog/context-mill)
release on their own cycles. A release reaches every user on their next run, so
test the release candidate before you merge it.

## How a release ships

Both repos use [release-please](https://github.com/googleapis/release-please).
Every PR title needs a
[conventional commit](https://www.conventionalcommits.org/) prefix like `feat:`
or `fix:`, because release-please builds the changelog and version from them.

|                       | Wizard                                                                                                                                                                                                                           | Context mill                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| What ships            | The `@posthog/wizard` npm package, and the hog archive on the GitHub release                                                                                                                                                     | Skills, agent prompts and menus                                                                            |
| The release candidate | The open release PR, `release-please--branches--main--components--wizard`                                                                                                                                                        | The open release PR in the context mill repo                                                               |
| What merging does     | [`publish.yml`](../.github/workflows/publish.yml) publishes the new version to npm once a maintainer approves it. [`release-please.yml`](../.github/workflows/release-please.yml) attaches the hog archive to the GitHub release | The build scans every skill with Warlock, publishes a GitHub release, marks it latest and mirrors it to S3 |
| When users get it     | The next time they run `npx @posthog/wizard@latest`                                                                                                                                                                              | On their next wizard run, with no wizard release                                                           |

Release the context mill first when both repos change, so the wizard can find
the new skills as soon as it ships.

## Prepare a monitoring plan

Before you test the release candidate, decide how you'll know the release is
healthy. Compare the new version with the last one on usage, run duration, cost
and completion rate. The
[`monitoring-a-wizard-release`](../.claude/skills/monitoring-a-wizard-release/SKILL.md)
skill lists the events, funnels and dashboards to watch.

## Test the release candidate

release-please keeps the release PR up to date with everything merged since the
last release. Run every check below on it before you merge it.

1. **Run the default program by hand. Never skip this.** Copy
   `wizard-workbench/apps/basic-integration/javascript-node/express-todo` into
   `/tmp/express-todo` and run `git init` in it. Then:

   ```bash
   gh pr checkout <release PR number>
   pnpm install
   node scripts/generate-version.cjs
   pnpm try --install-dir=/tmp/express-todo
   ```

   `pnpm try` runs from source, so it skips the build, but it needs the
   generated version file.

2. **Run wizard CI on the release PR.** Comment `/wizard-ci sample` on it.
   `sample` runs the first app for each framework, about 45 apps. To pair the
   wizard with an unreleased context mill branch, add `context-mill:<branch>`;
   on a context mill release PR, the same comment takes `wizard:<branch>`. The
   bot posts a results table and updates it as each app finishes. Look for 4 or
   5 out of 5, or a pass, on everything outside the
   [known broken evals](#known-broken-evals).

3. **Test what you added.** Run every program or skill the release changes by
   hand, in the real TUI. Attach the outro, the report and the diff the wizard
   made to your PR. Leave env and credential files out of the diff, even when
   git tracks them, and check the patch for keys before you attach it.

4. **Attach snapshots (recommended).** After you've run a program by hand once,
   comment `/wizard-ci-snapshots basic-integration/javascript-node/express-todo`
   on a wizard PR. It drives the real TUI, captures every screen and opens a
   workbench PR with the frames. For a big release, run the full sweep with the
   [prompt below](#sample-prompt-for-a-snapshot-sweep).

## Approve and confirm

1. Merge the release PR.
2. Ask another maintainer to approve the waiting "Publish release if new
   version" job in GitHub Actions.
3. When the job finishes, run `npx -y @posthog/wizard@latest --version` and
   confirm the new version.

If a release breaks runs, follow the on-call runbooks in the internal wiki.

## Sample prompt for a snapshot sweep

Paste this into Claude Code or Codex from the wizard workbench. Fill in the
release PR first.

```text
Run the wizard snapshot sweep for the release PR <URL> and post the evidence to it.

Setup:
- Wizard checkout on the release PR branch (`gh pr checkout <number>`), with `pnpm install`.
  The harness runs from source, so no build is needed.
- wizard-workbench .env has POSTHOG_PERSONAL_API_KEY (phx_), POSTHOG_WIZARD_PROJECT_ID,
  POSTHOG_REGION=us, WIZARD_PATH (the wizard checkout), CONTEXT_MILL_PATH, and a gateway
  token (POSTHOG_GATEWAY_TOKEN, or WIZARD_CI_GATEWAY_TOKEN_FILE).
- Use a throwaway PostHog project with a key scoped to it, never a project with real data.
- To test unreleased skills, run the context mill dev server on port 8765 and set
  POSTHOG_WIZARD_LOCAL_CONTEXT_MILL=true. Otherwise the run uses the latest release.

Run:
- The real-TUI snapshot sweep on every program that has src/programs/<id>/test/e2e.json.
- For each one: `pnpm wizard-ci-snapshots <app> --program <id>` from the workbench,
  with an app from apps/ that matches the program.
- Never scope it down to one app. If a program's e2e.json is broken, stop and report it.
  Don't fix it.

Check:
- Read each run's report and the wizard log. A frame that shows the outro is not a pass,
  check the run actually did the work.
- Check every frame for keys, tokens, emails, names, home paths, and project or notebook ids.
  Mask or skip any frame that shows one.

Post:
- Record each program with `pnpm wizard-ci-record --program <id> --drive` from the wizard
  checkout, and attach agg
  renders at about 980x690, as the exploring-the-wizard skill describes. Never render .ans
  frames through your own script.
- Post one PR comment with a <details> block per program, summary "<program>: <result>",
  and its checked renders in order inside it.
- List any program that failed, and why, at the top of the comment.
```

## Known broken evals

These wizard CI legs fail today for reasons that most releases do not touch. A
failure here does not block a release unless your change touches it. Last
checked on 2026-10-13.

Update this table in the PR that fixes or breaks an eval.

| Leg                                                                             | Why it fails                                                      | Link                                                                                    |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `warehouse/multi-source-next`                                                   | Postgres is not detected, so the source is never created          | [Run 37753362063](https://github.com/PostHog/wizard-workbench/actions/runs/37753362063) |
| `warehouse/zero-source`                                                         | The abort message changed, and the test still expects the old one | [Run 37753362063](https://github.com/PostHog/wizard-workbench/actions/runs/37753362063) |
| `warehouse-seeded/next-stripe`, `warehouse-seeded/next-stripe-declined`         | The Stripe source is never created                                | [Run 37753362063](https://github.com/PostHog/wizard-workbench/actions/runs/37753362063) |
| `warehouse/stripe-node`                                                         | Flaky. It failed twice in scheduled runs, then passed             | [Run 36743514167](https://github.com/PostHog/wizard-workbench/actions/runs/36743514167) |
| `feature-flags/django/django3-saas`, `feature-flags/next-js/15-app-router-saas` | The flags API returns 403, so no report is written                | [Run 36743514167](https://github.com/PostHog/wizard-workbench/actions/runs/36743514167) |
| `audit/*`                                                                       | Audit is read-only, so there is no diff and no PR to open         | [#1062](https://github.com/PostHog/wizard/issues/1062)                                  |
| `migrate/triplex`                                                               | Wizard CI never passes the required `--product` flag              |                                                                                         |
| `basic-integration/flutter/localsend`                                           | The app is a git submodule, so nothing gets committed             |                                                                                         |
| `mcp-stub-drift` job                                                            | A stubbed MCP tool is missing a scope                             | [Run 36743514167](https://github.com/PostHog/wizard-workbench/actions/runs/36743514167) |

Snapshot CI has gaps too:

- The test key lacks the scopes for warehouse sources, Replay Vision and audit
  live data. The sweep passes those programs without running them. See
  [#1328](https://github.com/PostHog/wizard/issues/1328).
- A failed run can hang or mislabel frames. See
  [#1333](https://github.com/PostHog/wizard/issues/1333).
