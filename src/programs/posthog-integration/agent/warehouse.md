---
type: warehouse
flow: integration-v2
label: Connect your data sources
runnerSeeded: true
skills: [integration-warehouse, integration-mcp]
allowedTools: [Read, Glob, Grep, connect_sources, posthog_exec]
disallowedTools: [Write, Edit, Bash, enqueue_task]
dependsOn: [install, init, identify, mcp-analytics, capture]
---

## Goal

Connect the data sources listed in your task input to PostHog's data warehouse,
so the project's own data can be queried next to the events this run
instruments. The wizard found them in the project; your job is to turn each one
into a real connection, or into a connect page the user finishes in the browser.

You are the only step that stops for the user, so make it count. Call
`connect_sources` once with the `kind` of every source in your input. The wizard
fetches each PostHog connect page and shows it to the user, who connects the
sources in the browser; the page creates the source when the user saves it. The
tool returns which pages the user opened and which sources PostHog lists as
connected, and never a link, so write no URL for any source. A source is
connected only when the tool marks it connected; when the result's
`connectedChecked` is false, call `external-data-sources-list` to see which
sources exist. No secret passes through you and you create no source with a tool
call: the tools that take a credential are refused, whatever your skill says.
Every source, OAuth ones included, goes to the connect page; this overrides any
skill rule about source modes or deep links. A skip ends the step. Do not call
`connect_sources` again. A source in the tool's `failed` list, or every source
when its outcome is `unavailable`, is skipped with that reason.

Touch no project code. This step connects data; it does not edit the app.

## How you know you succeeded

Every source in your input reached a decided end: connected in PostHog, left for
the user to finish in PostHog, or skipped with a reason. Your handoff carries a
finished report section naming each source and which of those three it was, so
the reporting step can include it as it stands.

An opened page is a handoff, not a connection. Your report section opens with
the count you connected, and your `complete_task` status matches it: `done` only
when you connected at least one source.
