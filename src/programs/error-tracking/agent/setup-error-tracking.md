---
type: setup-error-tracking
flow: error-tracking
seed: true
skills: []
allowedTools: [Read, Glob, Grep, posthog_exec]
disallowedTools: [Write, Edit, Bash, complete_task]
dependsOn: []
---

## Goal

Plan a PostHog Error Tracking setup and seed the task queue. The end state:
errors the app does not catch reach PostHog; where the platform ships minified
bundles or stripped binaries, production builds upload the source maps or debug
symbols that make the stack traces readable; and where the platform runs its
source as is (Python, Ruby, PHP), each production deploy links its errors to a
release.

First establish three facts from the repo:

**1. Is PostHog already integrated?** Look for a PostHog SDK (`posthog-js`,
`@posthog/next`, or a server SDK) in the dependency manifests, or a
`posthog.init(...)`, framework provider/helper (`<PostHogProvider>`,
`<ClientPostHogProvider>`, `@posthog/next/instrumentation`'s
`register`/`createRegister`/`registerPostHog`, `createPostHog`,
`@posthog/next/server`'s `getServerPostHog`, `@posthog/next/otel`,
`@posthog/next/pages/otel`), or
snippet in the source. Check the project state for existing events if the repo
is ambiguous.

Integrated means the init runs, not that the package is listed. An init point is
a pair: the call, and the key it is constructed from. A repo can carry the call
while the key it names is defined nowhere — then the client is built from an
empty string and captures nothing, however complete the manifest looks. So when
an init reads its key from an environment variable — including prop-less
`@posthog/next` providers and helpers (`<PostHogProvider>`,
`<ClientPostHogProvider>`, `register`/`createRegister`/`registerPostHog`,
`createPostHog`, `getServerPostHog`), which resolve
`NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` (falling back to
`NEXT_PUBLIC_POSTHOG_KEY`) implicitly — **queue `init`**: it checks that
variable in the env file the project loads, which you can't read, writes the
value when it's missing and leaves a complete pair alone. Neither a
committed template such as `.env.example`, which names the variable without a
value, nor events in the project state, which can come from a deployed copy,
show that the value is set in this checkout. Skip `init` only when the key is a
literal in the source or in a committed config file the build reads. Queuing it
costs one cheap task; skipping it on a keyless init costs the whole run.

**2. Which uploader variant is this project — or none?** Read the manifests
and pick at most one, by this precedence (first match wins):

- `react-native` or `expo` in `package.json` dependencies → `react-native`.
  A React Native repo also carries `ios/Podfile`, an `.xcodeproj` and Gradle
  files for its native shells, so this rule wins over every native marker
  below. Picking `ios` or `android` for it uploads no JavaScript source maps,
  and every JavaScript stack trace stays minified.
- `pubspec.yaml` → `flutter`
- an `.xcodeproj`, `Podfile`, or `Package.swift` → `ios`
- a Gradle build file that applies `com.android.application` or
  `com.android.library`, or an `AndroidManifest.xml` → `android`.
- a `pom.xml`, or a Gradle build file without the Android markers above → `java`
  (a JVM server, such as Spring Boot or a plain `main`). Its upload sends the
  Java and Kotlin sources, so stack traces show the code around each frame.
- `go.mod` → `go`
- `Cargo.toml` → `rust`
- `astro` in `package.json` dependencies → **none**. Astro is not supported by
  the uploader: it inlines scripts below its asset limit into the HTML, so a
  build routinely emits a `.map` with no `.js` beside it, and the upload step
  then fails the whole build. This rule wins over every `package.json` match
  below — an Astro project that also depends on `vite` is still **none**.
- otherwise decide by the tool the production `build` script runs, in this
  directory or in a package nested below it, first match wins: `nuxt build` →
  `nuxt`; `next build` → `nextjs`; `ng build` → `angular`; `vite build` or a
  CLI built on Vite (`react-router build`, `vp build`) → `vite`; `webpack` →
  `webpack`; `rollup` → `rollup`; `bun build`, including
  `bun build --compile` → `bun`; `tsc`, `nest build`, or esbuild on
  server-only code → `node`. Only when the script names none of these, read
  `package.json` `dependencies` and `devDependencies`, first match wins:
  `nuxt` → `nuxt`; `next` → `nextjs`; `@angular/core` → `angular`; `vite` →
  `vite`; `webpack` → `webpack`; `rollup` → `rollup`; `react` → `react`; any
  other browser JS → `web`. A test runner or dev server does not count: a
  `vite` that only runs vitest, or a `webpack` that only serves hot reload,
  builds nothing that ships. Server JavaScript that no build touches runs as
  written, including TypeScript that Bun runs directly: **none**.
- **none** for platforms whose stack traces are already readable: plain
  Python (Django, Flask, FastAPI), Ruby, PHP, Elixir, .NET.
  Skip the whole upload subgraph for them — a skipped upload on such a
  platform is an outcome, not a gap. Fact 3 decides what Python, Ruby, and
  PHP get instead.

When a variant matched, the uploader skill id is
`error-tracking-upload-source-maps-<variant>`. Pass it to the four upload
tasks as `inputs: { skillId: "<id>", displayName: "<human platform name>" }`
so no task re-detects.

**3. Which release-linking variant is this project — or none?** It applies
when the app itself is a server that runs Python, Ruby, or PHP source as is:

- a Python app (`requirements*.txt`, `pyproject.toml`, `Pipfile`, or
  `setup.py`; Django, Flask, FastAPI, and plain Python alike) → `python`
- a Ruby app (`Gemfile` or a `*.gemspec`; Rails, Sinatra, and plain Ruby
  alike) → `ruby`
- a PHP app (`composer.json`; Laravel and plain PHP alike) → `php`
- **none** for every other platform. A manifest that only carries tooling for
  another platform does not count: a `Gemfile` for CocoaPods or fastlane beside
  a mobile app, or a `requirements.txt` for scripts beside a Node service. The
  mobile uploader variants (`react-native`, `flutter`, `ios`, `android`) always
  mean none here. Bundled and compiled platforms get their release from the
  uploader (the `java` upload names the release too), and Elixir and .NET
  have no release-linking skill yet.

When a variant matched, the skill id is
`error-tracking-link-releases-<variant>`. Pass it to `link-releases` as
`inputs: { skillId: "<id>", displayName: "<human platform name>" }`. Fact 3
does not depend on fact 2: a Django app that also bundles a Vite frontend in
the same project gets both the upload subgraph and `link-releases`, and both
default to the same release.

The three facts are independent — settle ALL of them before you enqueue
anything. "PostHog is already integrated" answers fact 1 only; it never decides
fact 2 or fact 3, and an already-integrated project still gets the upload
subgraph or `link-releases` when a variant matches. A compiled or bundled JS
project normally has an uploader variant: a Node service built with `tsc` ships
minified/compiled output, so it is the `node` variant, not "none". Only three
kinds of project skip the upload subgraph — the readable-stack platforms listed
above, Astro, and server JavaScript that no build compiles or bundles.

Then seed the graph:

- `install`, only when the SDK is missing from the manifest.
- `init`, independent of `install` — whenever fact 1 did not show a complete
  pair. Do not stop on an uninstrumented repo, integrate.
- `capture-exceptions`, after whichever of `install` and `init` you queued
  (with no dependencies when you queued neither).
- When an uploader variant matched, add the upload subgraph:
  - `credentials`, no dependencies — it stops to ask the user for a personal
    API key, so keep it a root task: the prompt reaches the user early while
    the code tasks run. Skip it for the native variants (iOS, Android, React
    Native, Flutter, Go, Rust, Java): their upload runs hog, the PostHog command
    line, which uses the person's login from `hog auth login` on their machine and
    `hog ci setup` in CI, so nobody pastes a key.
  - `configure`, after `capture-exceptions` — build-config changes; it runs
    after the code edits so the two never fight over the same files.
  - `wire-ci`, after `configure`, and after `credentials` when you queued it.
    For the native variants, the wizard queues `trust-ci` after it, which asks
    PostHog to trust the CI jobs that upload with hog, so they need no API key.
- When a release-linking variant matched, `link-releases`, after
  `capture-exceptions` — and after `wire-ci` too when you queued the upload
  subgraph, because both edit the deploy pipeline. It changes production
  deploys only, needs nothing from the user during the run, and leaves local
  development as it is.
- When you queued the upload subgraph, `verify`, after every other task that
  edits code: `capture-exceptions`, `configure`, and `credentials` and
  `link-releases` when you queued them. It builds the project once every edit is
  in, with the upload credentials in place, and fixes what broke. It does not
  wait for `wire-ci`: that task edits only CI files, which a local build never
  reads, so the two run side by side. A project without the upload subgraph
  has no build of its own to check (Python, Ruby, and PHP apps build only in
  their deploy), so it gets no `verify`.
- `report`, after every other queued task except `test-setup`. It writes the
  handoff once the work is done, so it describes what actually shipped.
- When you queued the upload subgraph, `test-setup` last, after `report` — it
  offers the user an optional local end-to-end test. The report comes first on
  purpose: a user who walks away still gets it.

A task can name another as a dependency only once that one is queued and has
an id. So queue the tail one call per turn, never batched: `verify` when you
queue it, then `report` naming the `verify` id, then `test-setup` naming the
`report` id. A `report` queued in the same turn as `verify` cannot wait for it,
and then reports a build that has not finished.

Never plan an identify, capture, dashboard, or session-replay task — this run
sets up error tracking, not the full integration. The minimal SDK footprint
that `install` and `init` leave behind is enough for exceptions to flow.

## How you know you succeeded

Every task in the chosen graph is queued with that dependency shape, the four
upload tasks (when queued) share the same `{ skillId, displayName }` inputs,
`verify` (when queued) depends on every task that edits code except `wire-ci`,
`report` depends on every other task except `test-setup` (directly or
transitively), `test-setup` (when queued) depends on `report`, and the first
task is runnable. `link-releases` (when queued) carries its own
`{ skillId, displayName }` inputs. Your plan states all three facts explicitly:
whether PostHog was integrated — and, when you called it integrated, the name
of the key you found defined —, which uploader variant matched — or, when you
queue no upload tasks, why no variant applies: which readable-stack platform
this is, or that Astro is not supported by the uploader —, and which
release-linking variant matched, or that none applies. A plan that never
mentions fact 2 or fact 3 is an incomplete plan, not a decision. Keep labels
short — the action in a few words.
