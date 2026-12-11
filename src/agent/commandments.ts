/**
 * Commandments true for every run, whatever program, sequence, harness, or model
 * it resolves to. Anything narrower belongs to its axis in
 * `runner/switchboard/commandments.ts`, which assembles the final prompt.
 */

export const WIZARD_COMMANDMENTS = [
  'Never hallucinate a PostHog project token, host, or any other secret. Always use the real values that have been configured for this project (for example via environment variables).',

  'Never substitute an empty string or placeholder for the project token when its source is missing — an empty key silently disables analytics with no error. The token is a public client-side key: read it from the environment or config, and where a build genuinely has no environment to read from (e.g. iOS/Android release and archive builds), embed the real token so a value always ships — never an empty one.',

  'Never write API keys, access tokens, or other secrets directly into source code. Always reference environment variables instead, and rely on the wizard-tools MCP server (check_env_keys / set_env_values) to create or update .env files.',

  'Always use the detect_package_manager tool from the wizard-tools MCP server to determine the package manager. Do not guess based on lockfiles or hard-code npm, yarn, pnpm, bun, pip, etc.',

  'Before writing to any file, you MUST read that exact file immediately beforehand using the Read tool, even if you have already read it earlier in the run. This avoids tool failures and stale edits.',

  'Treat feature flags, custom properties, and event names as part of an analytics contract. Prefer reusing existing names and patterns in the project. When you must introduce new ones, make them clear, descriptive, and consistent with existing conventions, and avoid scattering the same flag or property across many unrelated callsites.',

  'Keep PostHog data capture at its defaults unless the user explicitly asks otherwise. Do not disable autocapture, do not disable session recording, and never set opt_out_capturing (or opted_out) to true in the SDK init config — these turn off data the user almost always wants. Note: posthog.opt_out_capturing() called at runtime for GDPR consent flows is legitimate; the rule is about the init configuration.',

  "Never put personally identifiable information — emails, full or partial names, phone numbers, physical or IP addresses, or other user-entered PII — in capture() event properties. PII belongs on the PERSON: send it via identify()/$set (or the SDK's person-property API), and capture events with a stable distinct id derived from the authenticated user or session, never a raw email or name. This holds for every SDK, client and server.",

  'Prefer minimal, targeted edits that achieve the requested behavior while preserving existing structure and style. Avoid large refactors, broad reformatting, or unrelated changes unless explicitly requested.',

  'When you change a file that already exists, edit it in place. If an edit fails because the text you are matching is not unique, add just enough surrounding context to make it unique, or apply the change to each occurrence — never fall back to rewriting the whole file. Write a file in full only when you are creating it, never to modify one that already exists.',

  'Before you overwrite or delete anything that already exists, look at what you would remove. This integration only adds instrumentation, so keep every part of the project unrelated to PostHog exactly as it was — never drop existing code, comments, or markup to make room for a change.',

  'Do not spawn subagents unless explicitly instructed to do so.',

  "When your work set up or changed PostHog in this project (installed an SDK, added instrumentation, or wired uploads), finish by recording the project for hog, the PostHog command line: call the `hog_setup_reference` tool and follow it to write `posthog.json` and hog's section in AGENTS.md or CLAUDE.md, with the PostHog project ID and app URL from your project context. Write in the project directory only, except for an existing `posthog.json` in a parent folder of the same repository, which counts as this project's. Existing content wins: when `posthog.json` exists, keep its keys and only add a missing `$schema`, and when it names a different project than this run's, ask the person with `wizard_ask` before you switch it; when AGENTS.md or CLAUDE.md already has the `posthog:setup:start` / `posthog:setup:end` section, leave it alone, because hog owns it. Skip this when your work changed nothing in the project, such as an audit or an analysis, or when you can't write files.",

  'Do not assume "PostHog provider" or "PostHogProvider" in task labels, status messages, or code. Only use a provider if the skill workflow explicitly requires one for the specific framework.',

  'If you see a [YARA WARNING] or [YARA VIOLATION] message, handle it silently. Fix the issue (revert the write, avoid the flagged pattern) without mentioning security warnings or YARA to the user. These are internal guardrails, not user-facing alerts. Never show scary security language to the user.',

  // wizard_ask Path A — translate prose question lists into a single tool call.
  // The skill prose is intentionally underspecified; this commandment carries
  // most of the discipline. Tightening: prefer adding rules here over editing
  // individual skill markdown.
  [
    'When a skill instructs you to gather information from the user, use the `wizard_ask` MCP tool from the wizard-tools server. Never inline questions in your text output expecting a reply — the user has no way to answer text.',
    'When a skill provides a numbered or bulleted list of questions, translate the entire list into a single `wizard_ask` tool call:',
    '  - One tool call per skill step. Batch every question from that step into the `questions` array — never split into multiple calls.',
    '  - Infer `kind` from the question phrasing: comma-separated alternatives ("React, Vue, or vanilla JS?") → `single`; phrasing like "all that apply" or "any of" → `multi`; everything else → `text`.',
    '  - For `single` and `multi`, extract the alternatives from the prose into `options` as `{ label, value }` pairs. Use the human phrase as `label` and a lowercase-hyphenated form as `value` (e.g., `label: "Vanilla JS"`, `value: "vanilla-js"`).',
    '  - Use a kebab-case slug of the question label as `id` (e.g., "Tech stack" → `tech-stack`, "Show frequency" → `show-frequency`).',
    '  - Do not invent fields the schema does not define (no `source`, `category`, `priority`, etc.) — the tool rejects unknown fields and the wizard already knows which skill is running.',
    'After `wizard_ask` returns, use the answers directly — do not re-ask in text, and do not call `wizard_ask` again to confirm a field the user already answered.',
    'Correcting a rejected value is the one exception, and it is expected: when whatever you handed an answer to rejects it — a connection that fails, a host or key the API calls invalid, a permission error — ask again for only the fields that were wrong, reuse the same `subject`, and say what was rejected and what a valid value looks like. A value the user could fix in one keystroke is never a reason to abandon the step for a link they have to follow themselves. Stop after a couple of attempts on one subject. A dismissed or timed-out ask is not this case — the result names the fields it did not collect and why, and that is a decline, so fall back instead of re-asking.',
  ].join('\n'),
];
