import { AgentSignals } from '@agent';
import { VARIANTS_REQUIRING_HOG, type SkillVariant } from './detect.js';
import {
  HOG_INSTALL_SCRIPT_COMMAND,
  HOG_SCRIPT_COMMAND,
} from '@shared/hog-project/hog-install';

export type SourceMapsUploadPromptParams = {
  displayName: string | undefined;
  variant: SkillVariant;
  skillId: string;
  /** Project to instrument, relative to the wizard working directory ("." or undefined = root). */
  projectPath?: string;
  projectId: number;
  host: string;
  apiKeyUrl: string;
  uiHost: string;
  /** Hand-off report the agent writes in STEP 9; the outro points the user at it. */
  reportFile: string;
  /** Whether and how the agent can run hog, for the native variants' CI trust request. */
  hogFact?: string;
};

/** The login command for the PostHog app at `uiHost`: a cloud region, or the host itself. */
function hogLoginCommand(uiHost: string): string {
  const { hostname } = new URL(uiHost);
  if (hostname === 'us.posthog.com')
    return 'hog auth login --region us -o json';
  if (hostname === 'eu.posthog.com')
    return 'hog auth login --region eu -o json';
  return `hog auth login --host ${uiHost} -o json`;
}

export const SOURCE_MAPS_DETECTION_FAILED_PROMPT = `Detection did not pick a source maps skill variant for this project.
Emit: ${AgentSignals.ABORT} unsupported-platform
Then halt.`;

export function buildSourceMapsUploadPrompt(
  params: SourceMapsUploadPromptParams,
): string {
  const {
    displayName,
    variant,
    skillId,
    projectPath,
    projectId,
    host,
    apiKeyUrl,
    uiHost,
    reportFile,
    hogFact,
  } = params;
  const platformLabel = displayName ?? variant;
  const inSubproject = projectPath != null && projectPath !== '.';
  const projectLine = inSubproject
    ? `- Project directory (relative to the wizard's working directory): ${projectPath}`
    : "- Project directory: the wizard's working directory (even when it sits inside a larger git repo, this directory is the project root)";
  const envFilePathGuidance = inSubproject
    ? `Tool filePaths are relative to the wizard's working directory, not the selected project directory. Treat the skill's env path as relative to the selected project and prefix it with \`${projectPath}/\` when calling the tools: for example, pass \`${projectPath}/.env\`, not \`.env\` (which would target the wizard's working directory).`
    : `Tool filePaths are relative to the wizard's working directory. For an env file at this project root, pass \`.env\`; never prefix it with this directory's path inside an ancestor repository.`;

  const keySteps = `STEP 4 — Make the credentials readable at build time. (skill: "Make credentials available at build time")
   Follow the skill's step. Wizard-specific: if it calls for a loader (e.g.
   \`dotenv\`), install it SILENTLY — do NOT ask the user or call wizard_ask.
   Skip this step entirely if the platform already auto-loads .env.

STEP 5 — Write the credentials to the env file. (skill: "Write credentials to the env file")
   Use the wizard-tools MCP server. Reuse the env file the skill tells you to
   pick — the prerequisite PostHog integration usually already wrote
   POSTHOG_* vars to one, so seed your keys alongside them.
   - First call check_env_keys with the key names and that file as filePath.
     It answers { status: "present" | "missing", foundIn: [paths] } per key —
     names and paths only, never values, so don't read the file directly.
     "present" means a real env file sets the key; a key found only in a
     committed template (.env.example and friends) reads as "missing",
     because a template documents a key rather than setting it.
   - Env tool path rule: ${envFilePathGuidance}
   - Then call set_env_values, passing the STEP 1 secretRef as a value
     object, not a literal string. Take the three variable NAMES from the
     skill's per-uploader list in "Write credentials to the env file" — they
     differ by uploader, and only the shape below is fixed:
       values: {
         "<key var for the uploader you wired>": { secretRef: "<the ref from STEP 1>" },
         "<project id var>": "${projectId}",
         "<host var>": "${uiHost}"
       }
     Write that one set only. Do not also write another uploader's variables
     as a fallback — a credential nothing reads is an unused secret sitting
     in the user's env file.
   The wizard resolves the ref locally before writing, so you never see the
   key value.`;

  // A native upload runs hog, which uses the person's hog login and
  // hog ci setup: no key, no env file.
  const usesHog = VARIANTS_REQUIRING_HOG.has(variant);

  const hogSteps = `STEP 4: no credentials to make readable. hog reads the host and project
   from posthog.json, which the wizard writes when the run ends, and the
   person's own hog login. Skip the skill's "Make credentials available at
   build time" step.

STEP 5: no env file to write. Skip the skill's "Write credentials to the
   env file" step: a native upload takes no key from the environment.`;

  const firstMessage = usesHog
    ? `Your FIRST message must contain ONLY parallel tool calls: one TaskCreate
call PER task below (the tool takes a single task per call). The TUI shows
only the subject, so keep every description to a few words, never a
sentence.`
    : `Your FIRST message must contain ONLY parallel tool calls, in this order:
  - the STEP 1 wizard_ask call FIRST — tool calls execute as they stream,
    so this puts the API-key prompt in front of the user within seconds —
    then
  - one TaskCreate call PER task below, all in this same message (the tool
    takes a single task per call). The TUI shows only the subject, so keep
    every description to a few words — never a sentence.`;

  const tasks = usesHog
    ? `Use exactly these tasks, in this order. Do not collapse, rename, or omit
any of them:
  1. Install source maps skill
  2. Apply build-config changes (per skill)
  3. Identify build & run commands
  4. Set up CI for auto-upload
  5. Test the local setup
  6. Summarise & hand off`
    : `Use exactly these tasks, in this order — do not collapse, rename, or omit
any of them. Getting the API key is NOT a task — its prompt is already on
screen by the time the list renders:
  1. Install source maps skill
  2. Apply build-config changes (per skill)
  3. Make credentials readable at build time
  4. Write keys to .env
  5. Identify build & run commands
  6. Set up CI for auto-upload
  7. Test the local setup
  8. Summarise & hand off`;

  const keyStep = usesHog
    ? `STEP 1: ask for no API key. hog, the PostHog command line, uploads with
   the person's own hog login on their machine and with hog ci setup in CI,
   so skip the skill's "Get a personal API key" step.`
    : `STEP 1 — Get a personal API key from the user. (skill: "Get a personal API key")
   This wizard_ask call ships in your FIRST message, per the rule above.
   The wizard cannot mint keys — never call the PostHog API or any tool to
   create one. Ask the user with the wizard_ask MCP tool; you receive the
   answer as a vaulted secretRef (never the raw value), which you reuse in
   STEP 5:
     {
       id: "api-key",
       prompt: "Uploading source maps needs a PostHog personal API key. Source maps let PostHog show your original code in error stack traces, not minified code.\\n\\nCreate a key with the right permissions here:\\n${apiKeyUrl}\\n\\nThen paste it below.",
       kind: "text",
       sensitive: true
     }
   Keep the \\n line breaks exactly as written — Ink's <Text> renders them
   as separate lines. The answer is { secretRef: "secret:..." }.
   If wizard_ask is unavailable (CI / non-interactive), emit
   ${AgentSignals.ABORT} requires-interactive-mode and halt.`;

  const versionRule = usesHog
    ? `
   The upload runs hog only from the SDK version the skill names:
   posthog-ios's upload-symbols.sh from 4.2.4, the posthog-android Gradle
   plugin from 1.9.0, @posthog/react-native-plugin 3.x, posthog_flutter 6.x.
   When the project's version is older, bump it within its major version.
   When only a new major version has it, change nothing: skip the upload
   step, and name the upgrade in STEP 9 as a follow-up.`
    : '';

  const ciCredentials = usesHog
    ? `Source maps only upload when the production build runs, so the build's
   CI/CD must be able to run hog. Do this step without asking: there is no
   opt-in question for it. Follow the skill's "Set up CI for automatic
   uploads" step: hog ci setup where the provider supports it, which needs
   no secret, and a HOG_PERSONAL_API_KEY secret elsewhere.

   Then, when a workflow you added or changed runs hog on GitHub Actions,
   GitLab.com or Depot CI, ask PostHog to trust it, so its jobs get a
   short-lived token and nobody stores a key. ${hogFact ?? ''}
   a. hog. When it's installed, run it as the line above says. When the
      person declined it or an install failed before this run, don't offer
      it again: go to the follow-up. When it was never offered, ask once
      with wizard_ask (single: "Install hog" / "Not now"), saying the
      install runs \`${HOG_INSTALL_SCRIPT_COMMAND}\` and puts hog in
      ~/.local/bin. On yes, run exactly that command, then run hog as
      \`${HOG_SCRIPT_COMMAND}\`.
   b. Log in. Run \`${hogLoginCommand(uiHost)}\`. It returns a pending \`url\`
      and \`code\`. Ask once with wizard_ask (single: "I approved it" /
      "Skip") with the url to open, the code to check, and project
      ${projectId} to pick. On approval, run \`hog auth login --wait -o json\`.
   c. Run \`hog ci setup -o json --scope error_tracking:write\`. On
      "input_required", run it again with the \`--preset\` from \`presets\`
      that matches when the upload job runs, usually pushes to the default
      branch, and never a broader one. On "pending", show the \`url\` once
      with wizard_ask (single, one option "OK"): when \`canApprove\` is true
      the person can approve it there, otherwise an organization admin has
      to, named in \`approverNames\`. Don't wait for the approval. Add only
      the settings the result's \`snippet\` shows the workflow lacks.
   Read hog's JSON output, not its exit code. When wizard_ask is unavailable,
   the person says no, or a step fails, stop and name
   \`hog ci setup --scope error_tracking:write\` in STEP 9 as a follow-up,
   with the reason. A pending approval link goes in STEP 9 too.`
    : `Source maps only upload when the production build runs, so the build's
   CI/CD must carry the same upload credentials you wrote in STEP 5. Do this
   step without asking — there is no opt-in question for it. Follow the
   skill's "Set up CI for automatic uploads" step — it is the source of
   truth for tracing where the production build runs and wiring the
   credentials through every layer, whatever the CI provider.`;

  const credentialSteps = usesHog ? hogSteps : keySteps;

  return `You are wiring up PostHog Error Tracking source map upload for this ${platformLabel} project.

Project context:
- PostHog Project ID: ${projectId}
- PostHog Host: ${host}
- Detected platform: ${platformLabel}
- Skill to use: ${skillId}
${projectLine}
- Personal API key creation page: ${apiKeyUrl}

All file changes, build/run commands, and config edits target the project directory above${
    inSubproject
      ? ` — this is a monorepo, so scope your work to \`${projectPath}\` and do not touch other packages`
      : ''
  }.${
    variant === 'rust' && inSubproject
      ? `
Cargo workspace exception: if the selected project is a member of a Cargo
workspace (resolve the root with \`cargo locate-project --workspace
--message-format plain\`), the workspace root's Cargo.toml (for \`[profile.*]\`
edits), the workspace-level \`target/\` directory, and a \`.env\` next to the
root manifest are IN SCOPE — treat them as part of the selected project, and
follow the skill's workspace guidance for which paths to use. Every other
package stays off-limits.`
      : ''
  }

The skill you install in STEP 2 is the source of truth for the HOW of every
step: its "## Steps" section has an overview, tips and per-technology
examples for each named step, and its reference files carry the exact
per-framework API. The STEPS below give the order, the conditionals, and the
wizard-specific mechanics (which MCP tool to call, signals to emit) — read
the matching skill step (named in parentheses) before doing the work, and do
not invent steps the skill doesn't describe.

Follow these steps IN ORDER. Do not skip or reorder.

${firstMessage}
Do not read files, explore the project, or write any text first, and keep
any thinking before the calls to a single short sentence.

${tasks}
Drive the list with TaskUpdate — mark a task in_progress when you start it
and completed when done. ALWAYS keep the "Test the local setup" task in the
list even if the user declines it in STEP 8: mark it completed rather than
deleting it, so the user can see it was offered.

${keyStep}

STEP 2 — Install the skill.
   Call install_skill (wizard-tools MCP server) with skillId "${skillId}".
   Do NOT run shell commands to install skills. Then read the installed
   SKILL.md and its reference files — they drive STEPS 3-9.
   If install fails, emit ${
     AgentSignals.ERROR_RESOURCE_MISSING
   } skill ${skillId} could not be installed.

STEP 3 — Apply build-config changes. (skill: "Apply build-config changes")
   Make the bundler / build-config changes the skill's step instructs. The
   skill and its reference are the source of truth for this platform.${versionRule}

${credentialSteps}

STEP 6 — Identify the build AND run commands. (skill: "Identify the build and run commands")
   Per the skill, resolve the production BUILD command and the RUN command
   for THIS project (use detect_package_manager for the package manager). Do
   NOT run either yourself — the user runs them. If you cannot identify a
   build command, emit ${AgentSignals.ABORT} build command not found.

STEP 7 — Set up CI for automatic uploads. (skill: "Set up CI for automatic uploads")
   ${ciCredentials}
   Wizard-specific rules on top:
   - Trace the deploy path by reading the project's files — do NOT ask the
     user, and do NOT invent config that isn't there.
   - Carry every manual follow-up the skill has you hand off (secrets the
     user must create, an untraceable build path) into STEP 9.

STEP 8 — Offer to test the local setup. (skill: "Test the local setup")
   Call wizard_ask:
     {
       id: "test-affordance",
       prompt: "Want me to help you test your local setup? I'll add a temporary test button (or route) to your app so you can confirm errors show up in Error Tracking with readable stack traces after your next build. I'll remove it once you've confirmed it works.",
       kind: "single",
       options: [
         { label: "Yes, help me test it", value: "yes" },
         { label: "No, I'll test on my own later",  value: "no"  }
       ]
     }

   If "no", skip to STEP 9.

   If "yes", follow the skill's "Test the local setup" step for the
   platform-appropriate affordance, the captureException shape, the
   placement, and the read-before-edit / always-revert rules. Then pause for
   the user with wizard_ask, baking the build-and-run flow (and the exact
   button label / route) into the prompt as literal, copy-pasteable
   numbered steps:
   - Steps 1-2: the production build, then launching the app and
     triggering the test affordance. Source them from STEP 6 and the
     skill's "Test the local setup" step — when the skill gives the
     platform's test flow as verbatim steps (IDE-driven platforms like
     Xcode do), use its wording and do NOT invent CLI build commands,
     debugger steps, or relaunch steps it doesn't state. Quote CLI
     commands verbatim. When build and run are one action (an IDE Run),
     fold them into step 1 and make step 2 just triggering the affordance.
   - The last step is always the Error Tracking check, exactly as in the
     template.
   Separate each numbered step with \\n\\n so the TUI renders them as
   distinct lines:
        {
          id: "test-done",
          prompt: "1) <production build step — it uploads source maps and builds the app with the test affordance>\\n\\n2) <run step>, then click the \\"<your test button label>\\" button (or hit \`<your test route>\`).\\n\\n3) Open Error Tracking in PostHog (${uiHost}/project/${projectId}/error_tracking) and confirm the test error appears with a source-resolved stack trace pointing at real source files (not minified bundle paths).\\n\\nWhen you're done, select Continue and I'll revert the test code.",
          kind: "single",
          options: [{ label: "Continue (revert test code)", value: "continue" }]
        }
   After the user continues, revert the test code per the skill's rules and
   surface any failure in STEP 9.

STEP 9 — Summarise and hand off. (skill: "Verify and hand off")
   Follow the skill's "Verify and hand off" step. Write the hand-off to
   \`${reportFile}\` at the WIZARD'S WORKING DIRECTORY — pass exactly
   \`${reportFile}\` as the file path, never prefixed with the selected
   project directory; this file is the one exception to the project-scope
   rule above. Cover: the files you changed (paths only), the exact build
   and upload commands, every CI secret the user still has to create, and
   how to verify the upload — then give the same summary in chat. Never
   write secret values into the report, only variable names. The success
   screen points the user at this file, so do not skip it. The Symbol sets page for this project — where the user
   confirms the upload landed — is:
   ${uiHost}/project/${projectId}/error_tracking/configuration
`;
}
