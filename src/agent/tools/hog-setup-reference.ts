/**
 * What the hog commandment asks a run that changed PostHog to write:
 * `posthog.json` and hog's section of AGENTS.md or CLAUDE.md. The agent reads
 * it through the `hog_setup_reference` tool, only when the rule applies.
 */
export const HOG_SETUP_REFERENCE = `# Record the PostHog project for hog

hog, the PostHog command line, reads which PostHog project a folder belongs to
from \`posthog.json\`, and coding agents learn to use hog from a PostHog section
in \`AGENTS.md\`. Write both as described here, so the project ends up the way
\`hog setup\` leaves it. Change nothing else, and run no commands for this step.

Below, \`{{host}}\` stands for the PostHog app URL from your project context,
without a trailing slash, and \`{{projectId}}\` for the PostHog project ID from
it. Put the real values in their place.

Existing content wins. hog may have written these files already, and what it
wrote stays. Write in the project directory only. The one exception is an
existing \`posthog.json\` in a parent folder of the same repository, found as
step 1 below says. Never write a file in a sibling directory or outside the
repository.

## posthog.json

1. Look for \`posthog.json\` in the project directory, then in each parent
   folder up to the repository root, the folder that holds \`.git\`. Stop at
   the first one you find: that is the existing file, because hog uses the
   closest \`posthog.json\`, and a new file in the project directory would
   shadow it. When the project isn't inside a git repository, look in the
   project directory only. When you find none, create it in the project
   directory.
2. A new file is exactly:

   \`\`\`json
   {
     "$schema": "https://raw.githubusercontent.com/PostHog/posthog/master/hog/posthog.schema.json",
     "host": "{{host}}",
     "projectId": {{projectId}}
   }
   \`\`\`

3. In a file that already exists, keep every key as it is. Add \`"$schema"\`
   with the URL above only when the file has none, and keep the file's
   indentation.
4. When its \`"host"\` or \`"projectId"\` names a different PostHog project than
   this run's, ask the person once with \`wizard_ask\`, \`single\`: name both
   projects and the path of the \`posthog.json\` that would change, and say
   that every folder under it uses that file. Ask whether to switch it to this
   run's project.
   Options, in this order: "Keep it" (\`keep\`) and "Switch to this project"
   (\`switch\`). On \`switch\`, set \`"host"\` and \`"projectId"\` to this
   run's values. On any other answer, or when you can't ask, leave the file as
   it is and name the mismatch in your report: hog and every build that uploads
   with it would use the project the file names.
5. When the file isn't a JSON object, leave it alone and say so in your report.

Never put a token or an API key in \`posthog.json\`.

## The PostHog section

The section goes in the project directory, next to \`posthog.json\`. It is
exactly these lines, the two marker comments included:

\`\`\`text
<!-- posthog:setup:start -->
## PostHog

This folder sends data to PostHog project {{projectId}} on {{host}}, set in \`posthog.json\`. Start PostHog tasks with these commands:

- Adding tracking for a new feature: \`hog skills read instrument-product-analytics\`
- Feature flags and experiments: \`hog skills read instrument-feature-flags\`, \`hog skills read instrument-experiments\`
- Debugging errors (error tracking): \`hog skills read instrument-error-tracking\`
- Logs, metrics, and tracing (APM): \`hog skills read instrument-logs\`, \`hog skills read instrument-metrics\`, \`hog skills read instrument-tracing\`
- Querying data from other tools (data warehouse): \`hog skills read instrument-data-warehouse\`
- Tracking how agents use an MCP server (MCP analytics): \`hog skills read instrument-mcp-analytics\`
- Checking metrics or answering product questions: pass the HogQL on stdin, as in \`hog query run - < query.sql\` (see \`hog skills search query data\` for how to write HogQL)
- Sending PostHog's browser requests through the app's own domain (reverse proxy): \`hog skills read instrument-reverse-proxy\`
- Anything else: \`hog skills search <keywords>\`
<!-- posthog:setup:end -->
\`\`\`

Copy it as it is, with the real host and project ID: \`<keywords>\` stays as
written.

1. A file that already has the \`posthog:setup:start\` or \`posthog:setup:end\`
   marker stays as it is: hog owns that section.
2. \`AGENTS.md\` gets the section otherwise. Create the file with only the
   section when it doesn't exist. When it exists, add a blank line and the
   section after its last line.
3. \`CLAUDE.md\` gets the section only when it exists already, in the same way.
   Leave it alone when it imports \`AGENTS.md\` (\`@AGENTS.md\` or \`@./AGENTS.md\`):
   Claude Code reads the section through the import. Never create a
   \`CLAUDE.md\`.
4. Leave a file alone, and say so in your report, when it is a link to a file
   outside that directory or to a file that isn't Markdown. A link to the other
   file in the same directory, such as \`CLAUDE.md\` to \`AGENTS.md\`, already has
   the section once you write it.
5. Keep everything outside the markers as it was.

Name each file you created or changed in your report.
`;
