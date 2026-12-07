A native upload runs hog, the PostHog command line, only from the SDK version
the skill names: posthog-ios's `upload-symbols.sh` from 4.2.4, the
posthog-android Gradle plugin from 1.9.0, `@posthog/react-native-plugin` 3.x,
and posthog_flutter 6.x. When the project's version is older, bump it within
its major version. When only a new major version has it, change nothing: skip
the upload step, and name the upgrade as a follow-up.
