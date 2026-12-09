/**
 * pi wizard_ask + set_env_values secret-vault contract (mirrors the MCP
 * server): sensitive text answers come back as `{secretRef}` — never the raw
 * value — and set_env_values resolves refs host-side into the .env file.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import {
  CANCELLED_SENTINEL,
  type WizardAskBridge,
} from '@agent/wizard-ask-bridge';
import { createWizardPiTools } from '../tools';
import { evaluateToolCall } from '../security';
import { allowedPiCodingTools, allowedOrchestratorTools } from '../task';
import {
  ASK_BATCH_THRESHOLD,
  ASK_CANCELLED_NOTE,
  ASK_MAX_QUESTIONS_PER_CALL,
  ASK_TIMED_OUT_NOTE,
  WIZARD_ASK_KIND_DESCRIPTION,
  WIZARD_ASK_SENSITIVE_DESCRIPTION,
  WIZARD_ASK_SUBJECT_DESCRIPTION,
  WIZARD_ASK_TOOL_DESCRIPTION,
  createEnvWriteRun,
  type EnvWriteRun,
} from '@agent/tools/tools';

const SECRET = 'phx_live_zendesk_token_123';

const makeTools = (
  answers: Record<string, string | string[]>,
  maxQuestions?: number,
  timedOut = false,
  envWrites?: EnvWriteRun,
) => {
  const request = vi.fn().mockResolvedValue({ answers, timedOut });
  const workingDirectory = mkdtempSync(join(tmpdir(), 'pi-tools-vault-'));
  const tools = createWizardPiTools({
    workingDirectory,
    skillsBaseUrl: 'http://localhost:0',
    askBridge: { request } as unknown as WizardAskBridge,
    maxQuestions,
    envWrites,
  });
  const byName = (name: string) => {
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`${name} not registered`);
    return tool;
  };
  return {
    request,
    workingDirectory,
    wizardAsk: byName('wizard_ask'),
    setEnvValues: byName('set_env_values'),
    checkEnvKeys: byName('check_env_keys'),
  };
};

const textOf = (result: unknown) =>
  (result as { content: [{ text: string }] }).content[0].text;

/** The ToolDefinition type wants the full runtime arity; the wizard tools only read (id, args). */
const call = (tool: { execute: unknown }, args: unknown): Promise<unknown> =>
  (tool.execute as (id: string, args: unknown) => Promise<unknown>)(
    'call-1',
    args,
  );

type ExecuteLoosely = (id: string, params: unknown) => Promise<unknown>;

describe('pi wizard_ask — sensitive answers are vaulted', () => {
  it('returns {secretRef}, never the raw value', async () => {
    const { wizardAsk } = makeTools({ token: SECRET, tracker: 'linear' });
    const result = await call(wizardAsk, {
      questions: [
        { id: 'token', prompt: 'Zendesk token', kind: 'text', sensitive: true },
        { id: 'tracker', prompt: 'Which tracker?', kind: 'text' },
      ],
    });
    const body = textOf(result);
    expect(body).not.toContain(SECRET);
    const { answers } = JSON.parse(body) as {
      answers: { token: { secretRef: string }; tracker: string };
    };
    expect(answers.token.secretRef).toMatch(/^secret:/);
    expect(answers.tracker).toBe('linear'); // non-sensitive stays literal
  });

  it('a cancelled sensitive answer is returned as the sentinel, not vaulted', async () => {
    const { wizardAsk } = makeTools({ token: CANCELLED_SENTINEL });
    const result = await call(wizardAsk, {
      questions: [
        { id: 'token', prompt: 'Zendesk token', kind: 'text', sensitive: true },
      ],
    });
    const { answers } = JSON.parse(textOf(result)) as {
      answers: { token: string };
    };
    expect(answers.token).toBe(CANCELLED_SENTINEL);
  });

  it('names the cancellation explicitly instead of leaving the sentinel to be read', async () => {
    // The agent's only signal used to be the sentinel string inside `answers`,
    // which says neither "this was not collected" nor who ended the prompt.
    const { wizardAsk } = makeTools({
      host: CANCELLED_SENTINEL,
      password: CANCELLED_SENTINEL,
    });
    const result = await call(wizardAsk, {
      questions: [
        { id: 'host', prompt: 'Host', kind: 'text' },
        { id: 'password', prompt: 'Password', kind: 'text', sensitive: true },
      ],
      subject: 'Postgres',
    });
    const { cancelled } = JSON.parse(textOf(result)) as {
      cancelled: { reason: string; questionIds: string[]; note: string };
    };
    expect(cancelled.reason).toBe('user-cancelled');
    expect(cancelled.questionIds).toEqual(['host', 'password']);
    expect(cancelled.note).toBe(ASK_CANCELLED_NOTE);
  });

  it('distinguishes a timed-out prompt from a dismissed one', async () => {
    // A timeout means nobody is reading the terminal, so every later prompt in
    // the run costs another full timeout before it fails the same way.
    const { wizardAsk } = makeTools(
      { host: CANCELLED_SENTINEL },
      undefined,
      true,
    );
    const result = await call(wizardAsk, {
      questions: [{ id: 'host', prompt: 'Host', kind: 'text' }],
    });
    const { cancelled } = JSON.parse(textOf(result)) as {
      cancelled: { reason: string; note: string };
    };
    expect(cancelled.reason).toBe('timed-out');
    expect(cancelled.note).toBe(ASK_TIMED_OUT_NOTE);
  });

  it('carries no cancellation envelope when every question was answered', async () => {
    const { wizardAsk } = makeTools({ host: 'db.example.com' });
    const result = await call(wizardAsk, {
      questions: [{ id: 'host', prompt: 'Host', kind: 'text' }],
    });
    expect(JSON.parse(textOf(result))).not.toHaveProperty('cancelled');
  });

  it('still rejects sensitive=true on non-text kinds', async () => {
    const { wizardAsk, request } = makeTools({});
    const result = await call(wizardAsk, {
      questions: [
        {
          id: 'pick',
          prompt: 'Pick one',
          kind: 'single',
          sensitive: true,
          options: [{ label: 'a', value: 'a' }],
        },
      ],
    });
    expect(textOf(result)).toMatch(/Only kind="text" answers can be sensitive/);
    expect(request).not.toHaveBeenCalled();
  });

  it('vaults a credential question that arrived without a kind', async () => {
    // A credential question is the one most likely to arrive bare, and
    // `sensitive` is legal only on `text`. Inferring the kind lets it through;
    // the schema used to reject the call before this handler ran.
    const { wizardAsk, request } = makeTools({ password: SECRET });
    const result = await call(wizardAsk, {
      questions: [
        { id: 'password', prompt: 'Database password', sensitive: true },
      ],
      subject: 'Postgres',
    });
    expect(request.mock.calls[0][0].questions[0].kind).toBe('text');
    const body = textOf(result);
    expect(body).not.toContain(SECRET);
    const { answers } = JSON.parse(body) as {
      answers: { password: { secretRef: string } };
    };
    expect(answers.password.secretRef).toMatch(/^secret:/);
  });

  it('sends a kind-less question with options to the overlay as a picker', async () => {
    const { wizardAsk, request } = makeTools({ auth: 'oauth' });
    await call(wizardAsk, {
      questions: [
        {
          id: 'auth',
          prompt: 'How do you want to authenticate?',
          options: [
            { label: 'OAuth', value: 'oauth' },
            { label: 'API key', value: 'key' },
          ],
        },
      ],
    });
    expect(request.mock.calls[0][0].questions[0].kind).toBe('single');
  });

  it('carries the shared secretRef guidance (parity with the MCP server)', () => {
    // The pi harness runs the orchestrator's warehouse credential task, so its
    // `sensitive` guidance must warn — like the MCP server's — that a vaulted
    // { secretRef } is rejected by the PostHog data-warehouse tools. Without it
    // the agent vaults a credential it must hand to source creation, the create
    // tool rejects the ref, and the task dead-ends into the browser fallback.
    const { wizardAsk } = makeTools({});
    const desc = (
      wizardAsk as unknown as {
        parameters: {
          properties: {
            questions: {
              items: {
                properties: { sensitive: { description?: string } };
              };
            };
          };
        };
      }
    ).parameters.properties.questions.items.properties.sensitive.description;
    expect(desc).toBe(WIZARD_ASK_SENSITIVE_DESCRIPTION);
    expect(desc).toMatch(/data-warehouse tools/);
    expect(desc).toMatch(/reject it/);
  });
});

describe('pi check_env_keys — failures arrive as rejections', () => {
  it('rejects rather than throwing synchronously on a traversal path', () => {
    // The tool has to be its own async boundary: checkEnvKeys throws on a
    // filePath that escapes the working directory, and pi wraps `execute` in a
    // plain non-async arrow, so a synchronous throw would leave the tool
    // instead of arriving as a failed tool call. Dropping `async` here — the
    // scan removed the last `await` — is what made that reachable.
    const { checkEnvKeys } = makeTools({});
    const run = () =>
      call(checkEnvKeys, { keys: ['ANY'], filePath: '../../etc/passwd' });

    expect(run).not.toThrow();
    return expect(run()).rejects.toThrow('Path traversal rejected');
  });

  it('answers normally for a path inside the working directory', async () => {
    const { checkEnvKeys } = makeTools({});
    const result = await call(checkEnvKeys, {
      keys: ['ANY'],
      filePath: '.env',
    });

    expect(JSON.parse(textOf(result))).toEqual({
      ANY: { status: 'missing', foundIn: [] },
    });
  });
});

describe('pi wizard_ask — the batching guard counts per subject', () => {
  /** One credential-style question, so each call is a realistic source ask. */
  const ask = (wizardAsk: { execute: unknown }, subject?: string) =>
    call(wizardAsk, {
      questions: [{ id: 'host', prompt: 'Database host?', kind: 'text' }],
      ...(subject === undefined ? {} : { subject }),
    });

  it('lets a five-source run ask once per source, all reaching the user', async () => {
    // The failure this fixes: with a run-wide count the third source tripped
    // the nudge, and agents read the nudge as a stop and fell back to links.
    const { wizardAsk, request } = makeTools({ host: 'db.example.com' });
    for (const kind of [
      'Postgres',
      'Stripe',
      'MySQL',
      'Hubspot',
      'Snowflake',
    ]) {
      const result = await ask(wizardAsk, kind);
      expect(textOf(result)).not.toMatch(/not sent/);
    }
    expect(request).toHaveBeenCalledTimes(5);
  });

  it('nudges the fourth rapid call about one source and does not send it', async () => {
    const { wizardAsk, request } = makeTools({ host: 'db.example.com' });
    for (let i = 0; i < ASK_BATCH_THRESHOLD; i++) {
      await ask(wizardAsk, 'Postgres');
    }
    const nudged = await ask(wizardAsk, 'Postgres');
    expect(textOf(nudged)).toMatch(/Not an error/);
    expect(request).toHaveBeenCalledTimes(ASK_BATCH_THRESHOLD);

    // The nudge fires once; the retry goes straight through.
    const retried = await ask(wizardAsk, 'Postgres');
    expect(textOf(retried)).not.toMatch(/Not an error/);
    expect(request).toHaveBeenCalledTimes(ASK_BATCH_THRESHOLD + 1);
  });

  it('keeps the run-wide guard for an agent that declares no subject', async () => {
    const { wizardAsk, request } = makeTools({ host: 'db.example.com' });
    for (let i = 0; i < ASK_BATCH_THRESHOLD; i++) {
      await ask(wizardAsk);
    }
    expect(textOf(await ask(wizardAsk))).toMatch(/Not an error/);
    expect(request).toHaveBeenCalledTimes(ASK_BATCH_THRESHOLD);
  });

  it('still stops at the per-run cap however many subjects were used', async () => {
    const { wizardAsk, request } = makeTools({ host: 'db.example.com' }, 3);
    for (const kind of ['Postgres', 'Stripe', 'MySQL']) {
      await ask(wizardAsk, kind);
    }
    const capped = await ask(wizardAsk, 'Snowflake');
    expect(textOf(capped)).toMatch(/cap reached/i);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('does not charge a cancelled ask against the per-run cap', async () => {
    // The skill promises a declined ask is free. With maxQuestions=1, a run of
    // cancellations must never exhaust the budget.
    const { wizardAsk, request } = makeTools({ host: CANCELLED_SENTINEL }, 1);
    for (let i = 0; i < 5; i++) {
      const result = await ask(wizardAsk, `Source${i}`);
      expect(textOf(result)).not.toMatch(/cap reached/i);
    }
    expect(request).toHaveBeenCalledTimes(5);
  });

  it('does not charge a bridge failure against the per-run cap', async () => {
    const { wizardAsk, request } = makeTools({}, 1);
    (
      request as unknown as { mockRejectedValue: (e: Error) => void }
    ).mockRejectedValue(new Error('overlay closed'));
    for (let i = 0; i < 3; i++) {
      expect(textOf(await ask(wizardAsk, `Source${i}`))).toMatch(
        /wizard_ask failed/,
      );
    }
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('exposes subject on the schema with the shared guidance', () => {
    const { wizardAsk } = makeTools({});
    const params = (
      wizardAsk as unknown as {
        parameters: { properties: { subject?: { description?: string } } };
      }
    ).parameters.properties;
    expect(params.subject?.description).toBe(WIZARD_ASK_SUBJECT_DESCRIPTION);
  });

  it('declares kind optional, with the shared guidance on what omitting it means', () => {
    const { wizardAsk } = makeTools({});
    const question = (
      wizardAsk as unknown as {
        parameters: {
          properties: {
            questions: {
              items: {
                required?: string[];
                properties: { kind: { description?: string } };
              };
            };
          };
        };
      }
    ).parameters.properties.questions.items;
    expect(question.required ?? []).not.toContain('kind');
    expect(question.properties.kind.description).toBe(
      WIZARD_ASK_KIND_DESCRIPTION,
    );
  });

  it('caps one call at the shared question limit, not a harness-local number', () => {
    // The orchestrator runs on pi, so this schema is the one in effect: a
    // limit below the widest connector form is what sends a database source
    // to the browser fallback.
    const { wizardAsk } = makeTools({});
    const questions = (
      wizardAsk as unknown as {
        parameters: {
          properties: { questions: { minItems?: number; maxItems?: number } };
        };
      }
    ).parameters.properties.questions;
    expect(questions.maxItems).toBe(ASK_MAX_QUESTIONS_PER_CALL);
    expect(questions.minItems).toBe(1);
  });

  it('shares one tool description with the MCP server', () => {
    const { wizardAsk } = makeTools({});
    expect((wizardAsk as unknown as { description: string }).description).toBe(
      WIZARD_ASK_TOOL_DESCRIPTION,
    );
  });
});

describe('pi set_env_values — resolves vault refs host-side', () => {
  it('roundtrip: minted ref → real value lands in .env, never in tool output', async () => {
    const { wizardAsk, setEnvValues, workingDirectory } = makeTools({
      token: SECRET,
    });
    const asked = await call(wizardAsk, {
      questions: [
        { id: 'token', prompt: 'Zendesk token', kind: 'text', sensitive: true },
      ],
    });
    const { answers } = JSON.parse(textOf(asked)) as {
      answers: { token: { secretRef: string } };
    };

    const written = await call(setEnvValues, {
      filePath: '.env',
      values: { ZENDESK_TOKEN: answers.token },
    });
    expect(textOf(written)).not.toContain(SECRET);
    const env = await readFile(join(workingDirectory, '.env'), 'utf8');
    expect(env).toContain(`ZENDESK_TOKEN=${SECRET}`);
  });

  it('gitignores the env file it just wrote, like the MCP facade does', async () => {
    // An iOS/Android project's .gitignore lists xcuserdata or build/, never
    // .env — so without this pass the personal API key the flow writes is
    // staged by the next `git add`.
    const { setEnvValues, workingDirectory } = makeTools({});
    await writeFile(join(workingDirectory, '.gitignore'), 'xcuserdata/\n');

    await call(setEnvValues, {
      filePath: '.env',
      values: { POSTHOG_CLI_HOST: 'https://us.posthog.com' },
    });

    const gitignore = await readFile(
      join(workingDirectory, '.gitignore'),
      'utf8',
    );
    expect(gitignore.split('\n')).toContain('.env');
    expect(gitignore).toContain('xcuserdata/');
  });

  it('refuses POSTHOG_KEY in a project that does not read it', async () => {
    const { setEnvValues, workingDirectory } = makeTools({});

    const result = await call(setEnvValues, {
      filePath: '.env',
      values: { POSTHOG_KEY: 'phc_test' },
    });

    expect(textOf(result)).toContain('is not a valid PostHog env var name');
    await expect(
      readFile(join(workingDirectory, '.env'), 'utf8'),
    ).rejects.toThrow();
  });

  it('keeps POSTHOG_KEY when the project code already reads it', async () => {
    // Refusing here forces a rename of working code, and a deploy step that
    // still passes POSTHOG_KEY then starts the app with an empty token.
    const { setEnvValues, workingDirectory } = makeTools({});
    await mkdir(join(workingDirectory, 'src'));
    await writeFile(
      join(workingDirectory, 'src', 'index.ts'),
      "const client = new PostHog(process.env.POSTHOG_KEY ?? '');\n",
    );

    const result = await call(setEnvValues, {
      filePath: '.env',
      values: { POSTHOG_KEY: 'phc_test' },
    });

    expect(textOf(result)).toContain('Updated 1 key(s)');
    expect(await readFile(join(workingDirectory, '.env'), 'utf8')).toMatch(
      /^POSTHOG_KEY=.*phc_test/m,
    );
  });

  it('keeps POSTHOG_KEY when only a startup script reads it', async () => {
    const { setEnvValues, workingDirectory } = makeTools({});
    await writeFile(
      join(workingDirectory, 'start.sh'),
      '#!/bin/sh\nAPP_TOKEN="$POSTHOG_KEY" exec ./server\n',
    );

    const result = await call(setEnvValues, {
      filePath: '.env',
      values: { POSTHOG_KEY: 'phc_test' },
    });

    expect(textOf(result)).toContain('Updated 1 key(s)');
  });

  it('does not count NEXT_PUBLIC_POSTHOG_KEY as a read of POSTHOG_KEY', async () => {
    const { setEnvValues, workingDirectory } = makeTools({});
    await writeFile(
      join(workingDirectory, 'providers.tsx'),
      'posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY!);\n',
    );

    const result = await call(setEnvValues, {
      filePath: '.env',
      values: { POSTHOG_KEY: 'phc_test' },
    });

    expect(textOf(result)).toContain('is not a valid PostHog env var name');
  });

  it('mixed values map: literal + secretRef written together, secret still never in output', async () => {
    const { wizardAsk, setEnvValues, workingDirectory } = makeTools({
      token: SECRET,
    });
    const asked = await call(wizardAsk, {
      questions: [
        { id: 'token', prompt: 'Zendesk token', kind: 'text', sensitive: true },
      ],
    });
    const { answers } = JSON.parse(textOf(asked)) as {
      answers: { token: { secretRef: string } };
    };

    const written = await call(setEnvValues, {
      filePath: '.env',
      values: {
        POSTHOG_HOST: 'https://us.posthog.com',
        ZENDESK_TOKEN: answers.token,
      },
    });
    expect(textOf(written)).not.toContain(SECRET);
    const env = await readFile(join(workingDirectory, '.env'), 'utf8');
    expect(env).toContain('POSTHOG_HOST=https://us.posthog.com');
    expect(env).toContain(`ZENDESK_TOKEN=${SECRET}`);
  });

  it.each(['.env.example', '.env.sample', '.env.template', '.env.dist'])(
    'refuses to write a credential into %s, and writes nothing',
    async (template) => {
      // check_env_keys now hands the agent file paths, and a template is one
      // of them. Writing there publishes the credential with the repository —
      // and the gitignore pass that follows does not help, because adding an
      // already-tracked file to .gitignore changes nothing.
      const { wizardAsk, setEnvValues, workingDirectory } = makeTools({
        token: SECRET,
      });
      const asked = await call(wizardAsk, {
        questions: [
          { id: 'token', prompt: 'Token', kind: 'text', sensitive: true },
        ],
      });
      const { answers } = JSON.parse(textOf(asked)) as {
        answers: { token: { secretRef: string } };
      };

      const result = await call(setEnvValues, {
        filePath: template,
        values: { ZENDESK_TOKEN: answers.token },
      });

      expect(textOf(result)).toMatch(/would be published/);
      await expect(
        readFile(join(workingDirectory, template), 'utf8'),
      ).rejects.toThrow();
    },
  );

  it('still writes a real env file whose name merely starts like a template', async () => {
    const { setEnvValues, workingDirectory } = makeTools({});

    const result = await call(setEnvValues, {
      filePath: '.env.example.local',
      values: { POSTHOG_HOST: 'https://us.posthog.com' },
    });

    expect(textOf(result)).not.toMatch(/would be published/);
    expect(
      await readFile(join(workingDirectory, '.env.example.local'), 'utf8'),
    ).toContain('POSTHOG_HOST=https://us.posthog.com');
  });

  it('an unknown ref fails with a clear error and writes nothing', async () => {
    const { setEnvValues, workingDirectory } = makeTools({});
    const result = await call(setEnvValues, {
      filePath: '.env',
      values: { ZENDESK_TOKEN: { secretRef: 'secret:not-a-real-ref' } },
    });
    expect(textOf(result)).toMatch(/not known to the vault/);
    await expect(
      readFile(join(workingDirectory, '.env'), 'utf8'),
    ).rejects.toThrow();
  });

  it('refs do not cross runs — a ref minted by one tool set is unknown to another', async () => {
    const runA = makeTools({ token: SECRET });
    const asked = await call(runA.wizardAsk, {
      questions: [
        { id: 'token', prompt: 'Zendesk token', kind: 'text', sensitive: true },
      ],
    });
    const { answers } = JSON.parse(textOf(asked)) as {
      answers: { token: { secretRef: string } };
    };

    const runB = makeTools({});
    const result = await call(runB.setEnvValues, {
      filePath: '.env',
      values: { ZENDESK_TOKEN: answers.token },
    });
    expect(textOf(result)).toMatch(/not known to the vault/);
  });
});

describe("pi set_env_values — only the run's own values go to files Git would commit", () => {
  const git = (cwd: string, ...args: string[]) =>
    spawnSync('git', args, { cwd, stdio: 'ignore' });

  /** A Git repo with a tracked `.env`, an ignored `.env.local`, and a vaulted ref for SECRET. */
  const setup = async () => {
    const tools = makeTools(
      { token: SECRET },
      undefined,
      false,
      createEnvWriteRun({
        projectApiKey: 'phc_public',
        projectId: 12345,
        host: {
          apiHost: 'https://us.i.posthog.com',
          appHost: 'https://us.posthog.com',
        },
      }),
    );
    const dir = tools.workingDirectory;
    git(dir, 'init', '-q');
    await writeFile(join(dir, '.gitignore'), '.env.local\n');
    await writeFile(join(dir, '.env'), 'EXISTING=1\n');
    git(dir, 'add', '-f', '.env');
    const asked = await call(tools.wizardAsk, {
      questions: [
        {
          id: 'token',
          prompt: 'Personal API key',
          kind: 'text',
          sensitive: true,
        },
      ],
    });
    const { answers } = JSON.parse(textOf(asked)) as {
      answers: { token: { secretRef: string } };
    };
    return { ...tools, ref: answers.token };
  };

  it('skips a phx key for a tracked .env and asks for a warning', async () => {
    const { setEnvValues, workingDirectory, ref } = await setup();

    const result = await call(setEnvValues, {
      filePath: '.env',
      values: { POSTHOG_CLI_API_KEY: ref, POSTHOG_PERSONAL_KEY: 'phx_literal' },
    });

    expect(textOf(result)).toContain(
      'Skipped POSTHOG_CLI_API_KEY, POSTHOG_PERSONAL_KEY',
    );
    expect(textOf(result)).toContain('Needs your attention');
    const env = await readFile(join(workingDirectory, '.env'), 'utf8');
    expect(env).not.toContain(SECRET);
    expect(env).not.toContain('phx_literal');
  });

  it('writes the token, host and project ID into a tracked .env', async () => {
    const { setEnvValues, workingDirectory } = await setup();

    const result = await call(setEnvValues, {
      filePath: '.env',
      values: {
        VITE_PUBLIC_POSTHOG_KEY: 'phc_public',
        VITE_PUBLIC_POSTHOG_HOST: 'https://us.i.posthog.com',
        POSTHOG_CLI_PROJECT_ID: '12345',
      },
    });

    expect(textOf(result)).not.toContain('Skipped');
    const env = await readFile(join(workingDirectory, '.env'), 'utf8');
    expect(env).toContain('VITE_PUBLIC_POSTHOG_KEY=phc_public');
    expect(env).toContain('VITE_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com');
    expect(env).toContain('POSTHOG_CLI_PROJECT_ID=12345');
  });

  it('writes any value into an ignored .env.local', async () => {
    const { setEnvValues, workingDirectory, ref } = await setup();

    await call(setEnvValues, {
      filePath: '.env.local',
      values: { POSTHOG_CLI_API_KEY: ref, OTHER_SETTING: 'anything' },
    });

    const env = await readFile(join(workingDirectory, '.env.local'), 'utf8');
    expect(env).toContain(`POSTHOG_CLI_API_KEY=${SECRET}`);
    expect(env).toContain('OTHER_SETTING=anything');
  });
});

describe('pi task wiring — wizard_ask pauses Write/Edit', () => {
  it('blocks write/edit while an ask is in flight, then reallows once answered', async () => {
    // Mirrors runPiTask: one askState shared between the ask tool
    // (onAskPendingChange) and the security fence (getWizardAskPending). The
    // regression this pins is the task path forgetting to connect them, which
    // let a task mutate files while its credential prompt sat open.
    const askState = { pending: false };
    let release!: (answers: Record<string, string>) => void;
    const request = vi.fn(
      () =>
        new Promise<{ answers: Record<string, string>; timedOut: boolean }>(
          (resolve) => {
            release = (answers) => resolve({ answers, timedOut: false });
          },
        ),
    );
    const [wizardAsk] = createWizardPiTools({
      workingDirectory: mkdtempSync(join(tmpdir(), 'pi-ask-pause-')),
      skillsBaseUrl: 'http://localhost:0',
      askBridge: { request } as unknown as WizardAskBridge,
      onAskPendingChange: (pending) => {
        askState.pending = pending;
      },
    }).filter((t) => t.name === 'wizard_ask');

    const gate = { getWizardAskPending: () => askState.pending };
    const write = { path: 'src/app.ts', content: 'x' };
    const edit = { path: 'src/app.ts', edits: [] };

    // Before asking, writes flow.
    expect((await evaluateToolCall('write', write, gate)).block).toBe(false);

    // Open the overlay but do not answer — the credential prompt is on screen.
    const inFlight = call(wizardAsk, {
      questions: [
        { id: 'pw', prompt: 'DB password', kind: 'text', sensitive: true },
      ],
    });
    await Promise.resolve();
    expect(askState.pending).toBe(true);
    expect((await evaluateToolCall('write', write, gate)).block).toBe(true);
    expect((await evaluateToolCall('edit', edit, gate)).block).toBe(true);

    // Answer — the overlay closes and writes flow again.
    release({ pw: CANCELLED_SENTINEL });
    await inFlight;
    expect(askState.pending).toBe(false);
    expect((await evaluateToolCall('write', write, gate)).block).toBe(false);
  });
});

describe('pi task tool grant — the names the inventory shows', () => {
  it('maps wizard vocab to the pi tools the agent actually calls', () => {
    // The bug this pins: the inventory used to show "Glob"/"Read"; the pi agent
    // calls `find`/`ls`/`read`. The grant is the pi names, so the inventory is too.
    expect([...allowedPiCodingTools(['Glob', 'Read'])].sort()).toEqual([
      'find',
      'ls',
      'read',
    ]);
    expect([...allowedPiCodingTools(['Bash'])]).toEqual(['bash']);
  });

  it('grants every queue tool a task does not disallow', () => {
    expect([...allowedOrchestratorTools(['enqueue_task'])].sort()).toEqual([
      'complete_task',
      'read_handoffs',
    ]);
  });
});

/** pi mounts no MCP server, so these native tools are the only ledger writer. */
describe('audit ledger tools', () => {
  it('seeds, resolves by id, and appends, at the path the watcher reads', async () => {
    const workingDirectory = mkdtempSync(join(tmpdir(), 'pi-audit-ledger-'));
    const tools = createWizardPiTools({
      workingDirectory,
      skillsBaseUrl: 'http://localhost:0',
    });
    const tool = (name: string) => {
      const found = tools.find((t) => t.name === name);
      if (!found) throw new Error(`${name} not registered`);
      return found;
    };
    const ledger = () =>
      JSON.parse(
        readFileSync(
          join(workingDirectory, '.posthog-audit-checks.json'),
          'utf8',
        ),
      ) as Array<{ id: string; status: string }>;
    const check = (id: string) => ({
      id,
      area: 'Installation',
      label: id,
      status: 'pending' as const,
    });

    await (tool('audit_seed_checks').execute as ExecuteLoosely)('1', {
      checks: [check('sdk-installed'), check('init-correct')],
    } as never);
    await (tool('audit_resolve_checks').execute as ExecuteLoosely)('2', {
      updates: [{ id: 'sdk-installed', status: 'pass' }],
    } as never);
    await (tool('audit_add_checks').execute as ExecuteLoosely)('3', {
      checks: [check('live-data-source-maps')],
    } as never);

    expect(ledger().map((c) => [c.id, c.status])).toEqual([
      ['sdk-installed', 'pass'],
      ['init-correct', 'pending'],
      ['live-data-source-maps', 'pending'],
    ]);
  });
});
