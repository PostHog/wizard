import hogCiSteps from './hog-ci-steps.md';
import hogSdkVersions from './hog-sdk-versions.md';

/** Text more than one prompt shares, by the name a prompt writes as `{{> name}}`. */
export const PROMPT_FRAGMENTS: Readonly<Record<string, string>> = {
  hogCiSteps: hogCiSteps.trim(),
  hogSdkVersions: hogSdkVersions.trim(),
};

/** A bundled prompt with each `{{> name}}` it writes replaced by the shared fragment of that name. */
export function withFragments(text: string): string {
  return text.replace(
    /\{\{> (\w+)\}\}/g,
    (placeholder, name: string) => PROMPT_FRAGMENTS[name] ?? placeholder,
  );
}
