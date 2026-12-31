import { ENV_STYLE_NAME } from '@shared/utils/env-scan';

const SHELL_OR_EXPANSION_SYNTAX = /[\s$`;&|<>()\\'"]/;

export function literalEnvValueRefusal(
  values: Record<string, string | { secretRef: string }>,
): string | null {
  const badName = Object.keys(values).find(
    (name) => !ENV_STYLE_NAME.test(name),
  );
  if (badName !== undefined) {
    return `Error: ${JSON.stringify(badName)} is not a valid env var name.`;
  }
  const key = Object.keys(values).find((name) => {
    const value = values[name];
    return typeof value === 'string' && SHELL_OR_EXPANSION_SYNTAX.test(value);
  });
  if (key === undefined) return null;
  return `Error: the value for "${key}" holds whitespace, a quote, "$", a backtick or another shell character, which dotenv loaders and shells read as a reference to another variable or a command. Write the literal value without them, or pass { secretRef } for a vaulted secret.`;
}
