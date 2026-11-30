---
type: http-logs
flow: integration-v2
label: Add HTTP log capture
model_pi: openai/gpt-5.6-terra
effort_pi: medium
model_sdk: claude-sonnet-5
effort_sdk: high
skills: []
skipWhen: [serverHttpHook:no]
allowedTools: [Read, Write, Edit, Glob, Grep, load_skill_menu, install_skill]
disallowedTools: [enqueue_task]
dependsOn: [capture]
optional: true
---

## Goal

Send each server request to PostHog as an `$http_log` event, so bots, crawlers
and AI agents that never run JavaScript show up in web analytics. Load the
`http-logs` skill menu, install the variant that matches the project's one
hook that sees every request (a Cloudflare Worker, Next.js root middleware, or
the server's request middleware), and follow its workflow.

Detection found a Wrangler config, a Cloudflare package or a root middleware
file. Confirm the hook in the code before editing. If the project has no hook
that sees every request, complete as `not needed` with the reason and make no
changes. Never add a Worker, a server or a middleware file the app does not
already run.

Add the capture in that one hook, keep it off the request path, and skip static
asset requests, as the skill describes. Leave the hook's existing behavior and
matchers as they are. The event is one POST to the capture API, so install no
PostHog SDK for it. Use the wizard's supplied project and region and the env
names from upstream handoffs; inspect and write environment files only through
`check_env_keys` and `set_env_values`. Do not request credentials or select a
different project.

## How you know you succeeded

HTTP log capture is added once in the project's request hook, or the task has a
clear skip reason. The handoff names the changed files and the env variable
names (never values), and gives one URL the user can request with a bot user
agent, such as `curl -A "GPTBot" <url>`, to see an `$http_log` event in
PostHog; delivery remains unverified until observed. Do not publish a separate
report.
