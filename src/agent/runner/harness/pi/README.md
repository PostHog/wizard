# Pi harness

The harness every program runs on, built on `@earendil-works/pi-coding-agent`.
Prefer orchestrated flows; linear execution remains useful for very simple tasks
and legacy support. See [runner policy](../../README.md#execution-policy).

## Entry points and transport

- [index.ts](index.ts): `run()` drives a linear conversation.
- [task.ts](task.ts): `runPiTask()` drives a seed or task conversation for
  orchestration. The backend's `runTask()` in index.ts loads it on first use.
- [gateway.ts](gateway.ts): shared scoped-token transport and model
  registration.

Model IDs with the `openai/` prefix use the Responses transport; Anthropic IDs
use the Messages transport. Both use the minted gateway token, not the user's
OAuth token directly. The gateway must admit the model and effort and support
its required Wizard or security-triage prompt shape. A model registry entry
alone cannot grant access.

## Tools and security

Pi sessions explicitly install tools and disable project-controlled extensions,
skills, context files, prompt templates, and themes. Shell subprocesses receive
a scrubbed environment. [security.ts](security.ts) adapts shared Wizard tool
permissions and warlock scanning to Pi's `tool_call` and `tool_result` events.
It distinguishes a blocked call from a latched critical violation that ends
work.

The linear path supplies file/exploration tools, shell, Wizard capabilities,
todos and bounded subagents. The orchestrator task path supplies its task and
handoff capabilities; it is not an identical tool roster. Inspect the entrypoint
and [tools](tools.ts) when extending either. [subagent.ts](subagent.ts) applies
the parent's subagent security gate, which shares its state and never allows
`rm`, to bounded exploration agents. A subagent gets no PostHog access, unless
its program lists MCP tools in `subagentPosthogTools`. It then gets
[`call_posthog_tool`](subagent-posthog.ts), which calls only those tools. The
security gate scans what it sends, as it does for a published report.

A program that sets `subagentPrompt`, as the audits do, defines the subagent
that resolves its audit checks. `dispatch_agent` then takes check ids in
`checks`, and [subagent-checks.ts](subagent-checks.ts) gives that subagent the
program's prompt and `audit_resolve_checks` for those ids only. The call that
leaves none of them pending ends its turn. If it stops earlier, it gets one
reminder. If ids are still pending after that, the dispatch fails and names
them. A refusal, a gateway failure, a cancel, a security violation or a spent
tool-call cap ends it with no reminder. The audit ledger decides what is
resolved, not what the subagent says.

[commandments.ts](../../switchboard/commandments.ts) assembles runtime/tool
guidance alongside flow/task context. The linear path also supplies MCP server
instructions when available. This local guidance is separate from the required
safety policy owned by the gateway.

## Completion limits

There is no general Pi assistant-turn cutoff. Linear execution can issue up to
20 continuation nudges when work remains; task execution can issue up to 3. The
security extension blocks tool calls beyond `MAX_TOOL_CALLS` (250); that counter
is distinct from assistant turns and continuation nudges. Preserve these
distinctions when diagnosing a run or reporting snapshot results.
