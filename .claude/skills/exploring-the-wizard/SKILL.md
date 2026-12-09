---
name: exploring-the-wizard
description:
  Drive the PostHog wizard headlessly against a throwaway app through wizard-ci
  MCP tools, inspect decisions, and capture the real TUI. Use for detection
  checks, end-to-end exploration, and recording a TUI clip or screenshots for a
  PR, post or doc.
compatibility:
  Designed for coding agents working on the PostHog wizard codebase with the
  wizard-ci MCP server.
metadata:
  author: posthog
  version: '5.0.1'
---

# Exploring the wizard as an agent

Drive the real TUI from this checkout using the `wizard-ci` MCP server in
`.mcp.json`. If its tools are unavailable, check registration and startup
errors; request approval only if the client reports that approval is missing.

Follow the [runner policy](../wizard-development/SKILL.md) for harness,
sequence, and gateway policy. For new exploration, launch the server with
`SNAP_HARNESS=pi`; prefer `SNAP_SEQUENCE=orchestrator` for the integration flow.
These are server environment variables, not MCP arguments. Restart an existing
server to change its environment. See the
[host architecture](../../../e2e-harness/ARCHITECTURE.md) for other programs,
overrides, and current limitations.

## Prepare the run

Copy the target app to a throwaway directory under `/tmp`: a full run edits
files and can create real PostHog resources. `open_app` replaces the active
wizard, so finish recording one app before opening another.

- **Detection only:** pass `appDir` and `projectId` (both required strings),
  with no key. Stop at `auth` without calling `run_agent`.
- **Full integration:** reuse the authorized phx key file path, separate gateway
  token file path, and project id;
  ask only for missing inputs. Prefer `keyFile` so the key stays out of tool
  arguments. Set `WIZARD_CI_GATEWAY_TOKEN_FILE` in the MCP server environment
  before launch (restart an existing server); it is not an `open_app` argument.
  The file must contain an already-issued gateway bearer, not the phx key.
  CI does not mint or refresh it. Never print or commit either secret. See
  [local credential setup](../../../docs/local-dev.md#credentials-for-local-ci-and-headless-runs). Read the
  [credential and region limitations](../../../e2e-harness/ARCHITECTURE.md#current-host-limitations)
  before starting: an inherited key can shadow `keyFile`, and the host currently
  hardcodes the US region.
- **Questions during the run:** launch the server with `E2E_ASK=true` to keep
  `wizard_ask` available in this CI session. Handle questions yourself through
  the actions below; fixed-route answer profiles do not drive the MCP route.

## Tool contract

The schema lives in
[`scripts/wizard-ci-mcp.no-jest.ts`](../../../scripts/wizard-ci-mcp.no-jest.ts).
It exposes exactly these tools:

| Tool             | Arguments                                                                    | Result                                                            |
| ---------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `open_app`       | `appDir`, `projectId`; optional `keyFile`, `apiKey`, `region` (`us` or `eu`) | First state, possibly before detection finishes                   |
| `read_state`     | None                                                                         | Current state, legal actions, and background run status           |
| `perform_action` | `action`; optional `params` object                                           | State after committing a legal action                             |
| `render_screen`  | None                                                                         | Current rendered screen as plain text, with ANSI removed          |
| `run_agent`      | None                                                                         | Starts the real program in the background and returns immediately |

Use `read_state.actions` for action ids and parameters; there is no
`list_actions` MCP tool. Framework identity is `session.integration`, with
`session.detectedFrameworkLabel` and `session.detectionComplete`. The separate
top-level `integration` field is the background status: `idle`, `running`,
`done`, or `failed`; `integrationError` holds a caught failure. Those two fields
are added by `read_state` and are absent from `perform_action` replies.

## Drive and record

This walk targets the default integration program; other programs expose their
own decisions through the same state and action contract.

1. Open the app, then poll `read_state` until `session.detectionComplete` before
   judging detection. Inspect `session.integration` and `setupQuestions`.
2. Capture `render_screen` before each decision and during task or phase
   changes. Save numbered frames such as `/tmp/wz-explore-snaps/01-intro.txt`.
3. Commit only actions currently offered. Common choices are below; the
   [action registry](../../../e2e-harness/action-registry.ts) defines the full
   set.
4. For a full run, confirm setup and call `run_agent` at `auth`. Continue
   reading state and handling overlays while it runs; polling alone cannot
   answer them.
5. Check `runPhase` (`idle`, `running`, `completed`, `error`), background
   status, and the rendered outro. On error, capture the frame and reason before
   dismissing it. `integration` says `failed` once the run's phase is `error`;
   a host exit can instead surface as a socket error.
6. After successful agent completion, finish the offered outro and follow-up
   actions. `session.flowComplete` turns true once the flow reaches its exit
   screen, which ends the run.

| Decision                                 | Action and `params`                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| Confirm intro / dismiss blocking outage  | `confirm_setup` / `dismiss_outage`                                                           |
| Answer setup question                    | `choose`, `{ key, value }` from `setupQuestions`                                             |
| Answer every question in a pending batch | `answer_question`, `{ answers: { questionId: value } }`; values are strings or string arrays |
| Cancel a question batch                  | `cancel_question`                                                                            |
| Accept or decline an optional task       | `resolve_notice`, `{ keep: true }` or `{ keep: false }`                                      |
| Finish outro                             | `dismiss_outro`                                                                              |
| Record MCP outcome                       | `set_mcp_outcome`, `{ outcome: "skipped" }` or `{ outcome: "installed", clients: [...] }`    |
| Dismiss suggested prompts / Slack step   | `dismiss` / `dismiss_slack`                                                                  |

The MCP action commits store state; recording an outcome does not perform the
installation. `runProgram` removes the skills a run installed when the run
ends, so the app has none left afterwards. Report which outcomes were
simulated. A completed run also needs a review of the app diff and expected
integration behavior before calling the integration valid.

MCP snapshots are plain `.txt`; the CI snapshot route writes colored `.ans`
frames. Keep the screen path and failure evidence with the snapshots. Do not
stop a progressing run at an invented turn count: the MCP exposes no turn limit;
Pi's continuation and tool-call guards are described in its
[harness README](../../../src/agent/runner/harness/pi/README.md).

## Record a clip

For a PR that changes the TUI, a launch post or a doc, record the real TUI instead of screen-recording a
terminal:

```sh
pnpm wizard-ci-record --program warehouse-source \
  --app ../wizard-workbench/apps/warehouse/multi-source-next \
  --until-screen warehouse-intro --out /tmp/clip.cast --html /tmp/clip.html
```

Without `--drive` it needs no PostHog key and creates no PostHog resources, so
it reaches only the screens the TUI shows before input: detection and the
program's intro. `--until-screen` takes a `read_state.currentScreen` id, such
as the ids in [`src/tui/screen-ids.ts`](../../../src/tui/screen-ids.ts) or a
program's `screen-ids.ts`. A run that never reaches it exits 1 and names the
last screen. Open the `--html` page to check the clip; it plays offline.

To record past the first input, add `--drive`. It walks the program's fixed e2e
profile (`src/programs/<program>/test/e2e.json`) through the real agent run,
the same walk `tui-snapshots.no-jest.ts` drives, so it creates real PostHog
resources. It reads `POSTHOG_PERSONAL_API_KEY` (or `POSTHOG_KEY_FILE`),
`PROJECT_ID` and `WIZARD_CI_GATEWAY_TOKEN_FILE` from the environment, and exits
2 naming whichever is missing. `--until-screen` is optional here: without it,
the recording runs until the walk ends. Setting `SNAP_RECORD=1` on
`tui-snapshots.no-jest.ts` writes the same recording to `SNAP_OUT/run.cast`.

Turn the `.cast` into an MP4 that X and LinkedIn accept with
[agg](https://docs.asciinema.org/manual/agg/) (`brew install agg`) and ffmpeg.
Keep `fps=30`: without it ffmpeg drops the GIF's last-frame delay, which cuts
the hold on the final screen.

```sh
agg --font-size 28 /tmp/clip.cast /tmp/clip.gif
ffmpeg -i /tmp/clip.gif -movflags +faststart -pix_fmt yuv420p \
  -vf "fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2" -c:v libx264 -crf 18 /tmp/clip.mp4
```

`--font-size 28` sizes the clip for a social post. For a PR, show the TUI at
the size a carbon unit sees it: run agg with no `--font-size`, `--cols` or
`--rows`, which renders the recorder's 100x30 terminal at about 980x690. Then
run the same ffmpeg line. GitHub plays the GIF or MP4 inline, so attach either.
For a still, take one frame of that MP4 (`ffmpeg -ss <seconds> -i
/tmp/clip.mp4 -frames:v 1 /tmp/still.png`) or screenshot a real terminal window
of about 100x30 at a normal font size, scaled to 1x if taken on a Retina
display.

PR evidence is only those renders at that size, unedited apart from masking the
secrets and personal data listed below. Never render `.ans` or `.txt` snapshots
through your own script, screenshot a page you built, or crop, recaption or
redraw a frame: reviewers need the terminal's real colors, font and spacing.

PR attachments are public and permanent, and the recording is the raw terminal
output with nothing redacted. Record without `--drive` whenever the screen
comes before the first input. A screen past it needs `--drive` against a
throwaway project with a key scoped to it, never a project with real data.
Before attaching, play the clip back and check every frame, not only the last,
for keys, tokens, emails, names, home paths, and project or notebook ids; mask
any you find. Attach only the GIF, MP4 or still, never the `.cast` or `--html`
file.

## Sweep the workbench

Fixtures live in the sibling repo at
`wizard-workbench/apps/basic-integration/<framework>/<app>`. Copy each app with
`rsync -a`, excluding `.git`, `node_modules`, and ecosystem build/dependency
directories such as `vendor`, `venv`, `Pods`, `build`, and `dist`. Verify a
failed copy before treating null detection as a regression; remove throwaway
copies after recording their results.

The shared log is `/tmp/posthog-wizard.log` unless the server's environment sets
`POSTHOG_WIZARD_LOG_FILE`. Record its byte count before a run
and read from that count plus one afterward. Run sweeps serially so their logs
remain attributable. `read_state` omits `frameworkContext`; an empty
`setupQuestions` list alone does not prove a router mode. When necessary,
inspect the detector under [`src/services/frameworks/`](../../../src/services/frameworks/) against
the same fixture.
