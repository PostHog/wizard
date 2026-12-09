---
type: warehouse
flow: integration-v2
label: Connect your data sources
runnerSeeded: true
skills: [integration-warehouse, integration-mcp]
allowedTools: [Read, Glob, Grep, wizard_ask, posthog_exec]
disallowedTools: [Write, Edit, Bash, enqueue_task]
dependsOn: []
---

## Goal

Connect the data sources listed in your task input to PostHog's data warehouse,
so the project's own data can be queried next to the events this run
instruments. The wizard found them in the project; your job is to turn each one
into a real connection, or into a link the user can finish in the browser.

You are the only step that stops to ask the user for anything, so make the ask
count. For each source, call `data-warehouse-source-connect-link` with its
`source_type` and append `&return_to=index` to the `connect_url` it returns.
With that parameter the page creates the source when the user saves it. Share
every one of those links in one `wizard_ask` call, plus the `index_url` as the
place to connect several in a row. No secret passes through you and you create
no source with a tool call: the tools that take a credential are refused,
whatever your skill says. Every source, OAuth ones included, goes to the connect
page; this overrides any skill rule about source modes or deep links. When the
user answers that they are done, call `external-data-sources-list` to see which
sources now exist. A decline ends the ask. Do not re-ask.

Touch no project code. This step connects data; it does not edit the app.

## How you know you succeeded

Every source in your input reached a decided end: connected in PostHog, handed
back as a link to finish, or skipped with a reason. Your handoff carries a
finished report section naming each source and which of those three it was, so
the reporting step can include it as it stands.

A link is a handoff, not a connection. Your report section opens with the count
you connected, and your `complete_task` status matches it: `done` only when you
connected at least one source.
