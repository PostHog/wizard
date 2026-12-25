# Runbook: Warlock kill switch (retired)

**Status:** Retired. Both the `wizard-warlock-disabled` feature flag and the
`POSTHOG_WIZARD_WARLOCK_DISABLED` environment variable were removed when the
deprecated Anthropic Agent SDK harness (`src/agent/agent-interface.ts`) was
deleted.

## Current behavior

- Pi (`src/agent/runner/harness/pi/security.ts`) runs Warlock / YARA scanning
  unconditionally on tool execution and skill installs. No runtime bypass flag
  or environment variable is currently wired in Pi.
- Regression coverage runs on every build via `scripts/warlock-smoke-test.ts`.
- If a Warlock rule causes false positives in the field, fix or tune the rule in
  `PostHog/warlock`, bump `@posthog/warlock`, and cut a release.

## Related

- Scanner engine & rules: the
  [`@posthog/warlock`](https://www.npmjs.com/package/@posthog/warlock) package
  (source in the internal `PostHog/warlock` repo).
- Shared scanning & triage policy:
  [`src/agent/yara-hooks.ts`](../../src/agent/yara-hooks.ts).
- Pi tool-event enforcement:
  [`src/agent/runner/harness/pi/security.ts`](../../src/agent/runner/harness/pi/security.ts).
- Feedback / questions: wizard@posthog.com.
