---
type: hog-project
label: Save the PostHog project for hog
runnerSeeded: true
optional: true
skills: []
allowedTools: [Read, Write, Edit, Glob, Grep]
disallowedTools: [Bash, enqueue_task]
dependsOn: []
---

## Record the PostHog project for hog

hog, the PostHog command line, reads which PostHog project a folder belongs to
from `posthog.json`, and coding agents learn to use hog from a PostHog section
in `AGENTS.md`. Write both as described here, so the project ends up the way
`hog setup` leaves it. Change nothing else, and run no commands for this step.

Below, `{{host}}` stands for the PostHog app URL, without a trailing slash, and
`{{projectId}}` for the PostHog project ID. Put the real values in their place.

### posthog.json

1. Look for `posthog.json` in the project directory, then in each parent
   directory up to the repository root, the first directory that holds `.git`.
   Use the first one you find. When there is none, create `posthog.json` in the
   project directory.
2. A new file is exactly:

   ```json
   {
     "$schema": "https://raw.githubusercontent.com/PostHog/posthog/master/hog/posthog.schema.json",
     "host": "{{host}}",
     "projectId": {{projectId}}
   }
   ```

3. In a file that already exists, set `"host"` to `"{{host}}"` and `"projectId"`
   to the number `{{projectId}}`. Add `"$schema"` with the URL above only when
   the file has none. Keep every other key and its value, and keep the file's
   indentation.
4. When the file isn't a JSON object, leave it alone and say so in your report.

Never put a token or an API key in `posthog.json`.

### The PostHog section

The section goes in the directory that holds the `posthog.json` from above. It
is exactly these lines, the two marker comments included:

```text
<!-- posthog:setup:start -->
## PostHog

This folder sends data to PostHog project {{projectId}} on {{host}}, set in `posthog.json`. Start PostHog tasks with these commands:

- Adding tracking for a new feature: `hog skills read instrument-product-analytics`
- Feature flags and experiments: `hog skills read instrument-feature-flags`, `hog skills read instrument-experiments`
- Debugging errors (error tracking): `hog skills read instrument-error-tracking`
- Logs, metrics, and tracing (APM): `hog skills read instrument-logs`, `hog skills read instrument-metrics`, `hog skills read instrument-tracing`
- Querying data from other tools (data warehouse): `hog skills read instrument-data-warehouse`
- Tracking how agents use an MCP server (MCP analytics): `hog skills read instrument-mcp-analytics`
- Checking metrics or answering product questions: `hog query run "<HogQL>"` (see `hog skills search query data` for how to write HogQL)
- Sending PostHog's browser requests through the app's own domain (reverse proxy): `hog skills read instrument-reverse-proxy`
- Anything else: `hog skills search <keywords>`
<!-- posthog:setup:end -->
```

Copy it as it is, with the real host and project ID: `<HogQL>` and
`<keywords>` stay as written.

1. `AGENTS.md` always gets the section. Create the file with only the section
   when it doesn't exist. When it has both markers, replace everything from the
   start marker to the end marker with the section. When it has neither, add a
   blank line and the section after its last line.
2. `CLAUDE.md` gets the section only when it exists already, in the same way.
   Leave it alone when it imports `AGENTS.md` (`@AGENTS.md` or `@./AGENTS.md`)
   and has no markers of its own: Claude Code reads the section through the
   import. Never create a `CLAUDE.md`.
3. Leave a file alone, and say so in your report, when it has only one of the
   two markers, or when it is a link to a file outside that directory or to a
   file that isn't Markdown. A link to the other file in the same directory,
   such as `CLAUDE.md` to `AGENTS.md`, already has the section once you write
   it.
4. Keep everything outside the markers as it was.

Name each file you created or changed in your report.
