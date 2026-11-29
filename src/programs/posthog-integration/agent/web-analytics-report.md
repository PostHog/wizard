---
type: web-analytics-report
flow: integration-v2
label: Propose web analytics setup
runnerSeeded: true
model_pi: openai/gpt-5.6-terra
effort_pi: medium
model_sdk: claude-sonnet-5
effort_sdk: medium
skipWhen: [webFrontend:no]
allowedTools: [Read, Glob, Grep]
disallowedTools: [Write, Edit, Bash, enqueue_task, wizard_ask, posthog_exec, mcp__wizard-tools__set_env_values]
dependsOn: [capture, review]
---

## Goal

Nobody can answer questions in this run, so propose how to finish web analytics
for this app and change nothing. You have no PostHog tool: the user applies the
proposal later in PostHog.

### 1. Check pageview capture, read-only

Read the posthog-js init the `init` handoff names. Pageviews are covered on
every route when the init sets `defaults` to `'2025-05-24'` or a later date, or
sets `capture_pageview: 'history_change'`, or when the app captures `$pageview`
itself on each router change. A multi-page app, where every route is a full page
load, is covered by the default. Where an SPA is covered by none of these, report
the gap with the one-line init change that fixes it.

A `*.posthog.com` `api_host` means ad blockers can drop events: say that a
reverse proxy fixes this, and point to https://posthog.com/docs/advanced/proxy.

### 2. Find the site's domain

Look for the app's public URL in the code: a site URL key in `.env.example`,
`metadataBase` or `site` in the framework config, `homepage` in `package.json`,
a `CNAME` file, or the domains in `vercel.json`, `netlify.toml` or `wrangler.toml`.
Never propose `localhost`, a preview deploy or a placeholder.

### 3. Propose conversion goals

Your task input carries `conversionCandidates` from the wizard's scan, best
first, and `successRoutes`. Keep that order. The `capture` handoff and
`.posthog-wizard-cache/.posthog-events.json` name the events this run
instrumented. For each candidate, propose an action with one step: its
`posthogEvent` or the event the capture task added, or else a `$pageview` whose
URL contains a success route that follows it. A candidate with neither is an
event to add.

## How you know you succeeded

Your handoff carries a report section listing, best first: the pageview check,
the reverse proxy status, the domain to add to the project's authorized URLs,
web vitals and heatmaps to turn on, and the conversion goals to create. Your
`complete_task` status is `not needed`.
