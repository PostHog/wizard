/**
 * Wizard capabilities as pi custom tools (#5). pi does not mount MCP servers,
 * so the tools the wizard prompt depends on — skill discovery/install and
 * fenced `.env` edits — are exposed to pi as native `defineTool` tools backed
 * by the same helpers the claude-agent-sdk path uses (`fetchSkillMenu`,
 * `installToolSkill`, `checkEnvKeys`, `mergeEnvValues`). Same tool names as the
 * MCP server so the shared prompt is unchanged. `wizard_ask` is wired here too
 * (same schema, caps, and askBridge as the MCP tool) so interactive programs
 * can interview the user on pi; without a bridge (CI) it errors on call.
 * Sensitive answers are vaulted to `{secretRef}` and resolved host-side by
 * set_env_values — the raw value never enters the model conversation.
 */

import fs from 'fs';
import path from 'path';
import { Type } from 'typebox';
import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { analytics } from '@utils/analytics';
import { logToFile } from '@utils/debug';
import {
  ASK_MAX_QUESTIONS_PER_CALL,
  AUDIT_ADD_CHECKS_DESCRIPTION,
  AUDIT_ADD_CHECKS_PARAM_DESCRIPTION,
  AUDIT_RESOLVE_CHECKS_DESCRIPTION,
  AUDIT_RESOLVE_CHECKS_PARAM_DESCRIPTION,
  AUDIT_SEED_CHECKS_DESCRIPTION,
  AUDIT_SEED_CHECKS_PARAM_DESCRIPTION,
  AUDIT_STATUSES,
  CHECK_ENV_KEYS_DESCRIPTION,
  CHECK_ENV_KEYS_FILE_PATH_DESCRIPTION,
  DEFAULT_ASK_MAX_QUESTIONS,
  ENV_FILE_PATH_DESCRIPTION,
  WIZARD_TOOL_NAMES,
  addAuditChecks,
  checkEnvKeys as checkEnvKeysCore,
  resolveAuditChecks,
  seedAuditChecks,
  createAskAccounting,
  describeAskCancellation,
  ensureGitignoreCoverage,
  mergeEnvValues,
  normaliseAskSubject,
  resolveAskQuestionKinds,
  resolveEnvWriteTarget,
  resolveEnvSecretRefs,
  templateEnvWriteRefusal,
  legacyKeyNameRefusal,
  vaultSensitiveAnswers,
  WIZARD_ASK_KIND_DESCRIPTION,
  WIZARD_ASK_SENSITIVE_DESCRIPTION,
  WIZARD_ASK_SUBJECT_DESCRIPTION,
  WIZARD_ASK_TOOL_DESCRIPTION,
  HOG_SETUP_REFERENCE_TOOL,
} from '../../../tools/tools';
import { fetchSkillMenu } from '@shared/skill-menu';
import {
  TRIAGE_CAP_MESSAGE,
  triageBudgetSpent,
  type TriageProvider,
} from '@agent/triage-classifier';
import {
  scanInstalledSkill,
  scanInstalledSkillFile,
} from '../../../yara-hooks';
import {
  incompleteSkillMessage,
  installToolSkill,
} from '../../sequence/orchestrator/repackaged-skills';
import type { MatchKeys } from '@shared/skill-resolution';
import type { ProgressEmitter } from '../../../progress';
import {
  isFullyCancelled,
  type WizardAskBridge,
} from '../../../wizard-ask-bridge';
import {
  PUBLISH_HANDOFF_CONTENT_DESCRIPTION,
  PUBLISH_HANDOFF_DESCRIPTION,
  PUBLISH_HANDOFF_TOOL_NAME,
  publishHandoff,
} from '../../../tools/handoff';
import {
  PUBLISH_PROGRAM_RESULT_DESCRIPTION,
  PUBLISH_PROGRAM_RESULT_PARAM_DESCRIPTION,
  PUBLISH_PROGRAM_RESULT_TOOL_NAME,
  allowsPublishProgramResult,
  publishProgramResult,
} from '../../../tools/program-result';
import {
  CONNECT_SOURCES_DESCRIPTION,
  CONNECT_SOURCES_KINDS_DESCRIPTION,
  CONNECT_SOURCES_TOOL_NAME,
  MAX_CONNECT_SOURCE_KINDS,
  allowsConnectSources,
  connectSources,
  connectSourcesRefusal,
  type ConnectSourcesAnswerer,
} from '../../../tools/connect-sources';
import { createSecretVault } from '@shared/secret-vault';
import {
  AUDIT_CHECKS_FILE,
  type AuditCheck,
  type AuditStatus,
} from '@shared/audit-ledger';
import { makeMutex } from '@utils/atomic-ledger';
import {
  INSTALL_HOG_TOOL_DESCRIPTION,
  INSTALL_HOG_TOOL_NAME,
  allowsInstallHog,
  installHog,
} from '../../../tools/install-hog';
import { withMode } from './index';
import {
  detectNodePackageManagers,
  type PackageManagerDetector,
} from '@utils/package-manager';

function text(s: string): {
  content: [{ type: 'text'; text: string }];
  details: unknown;
} {
  return { content: [{ type: 'text', text: s }], details: {} };
}

export interface PiToolsContext {
  workingDirectory: string;
  skillsBaseUrl: string;
  /** Framework's package-manager detector. Defaults to Node detection. */
  detectPackageManager?: PackageManagerDetector;
  /** Drives the `wizard_ask` overlay. Omitted in CI → the tool errors on call. */
  askBridge?: WizardAskBridge;
  /** Per-run cap on wizard_ask calls. Defaults to {@link DEFAULT_ASK_MAX_QUESTIONS}. */
  maxQuestions?: number;
  /** Overlay open/closed signal — the security gate blocks Write/Edit while open. */
  onAskPendingChange?: (pending: boolean) => void;
  /** Program disallow list; gates wizard_ask here since pi tools carry bare names the MCP-prefixed security gate misses. */
  disallowedTools?: readonly string[];
  connectSources?: ConnectSourcesAnswerer;
  /** Program or task allow list; opt-in tools such as `publish_program_result` register only when it names them. */
  allowedTools?: readonly string[];
  /** Tools the run never registers, whatever an allow list says, such as `install_hog` after a person refused it. */
  deniedTools?: readonly string[];
  /** Scan-triage classifier, resolved once in bootstrap. Absent → scans fail closed. */
  triageProvider?: TriageProvider;
  /** The run's match keys, which pick the framework's pack for a skill `install_skill` completes from it. */
  matchKeys?: () => MatchKeys;
  /** Where `publish_handoff` reports. Absent → the handoff is written but reported nowhere. */
  emit?: ProgressEmitter;
  /** Set for one task of an orchestrated run: `publish_handoff` then reminds it to report with complete_task. */
  taskAgent?: boolean;
  /** The program running, so its `publish_handoff` notebook stays separate from another program's. */
  programId?: string;
  /** The program mirrors the handoff report into a PostHog notebook. */
  handoffNotebook?: boolean;
  /** Program text `publish_handoff` appends to the report. */
  handoffAppendix?: () => string | undefined;
}

export function createWizardPiTools(ctx: PiToolsContext): ToolDefinition[] {
  const {
    workingDirectory,
    skillsBaseUrl,
    askBridge,
    onAskPendingChange,
    triageProvider,
  } = ctx;
  const detectPackageManager =
    ctx.detectPackageManager ?? detectNodePackageManagers;
  const askMaxQuestions = ctx.maxQuestions ?? DEFAULT_ASK_MAX_QUESTIONS;
  // Per-run wizard_ask accounting (total cap + one-time per-subject adjacency
  // nudge). Same shared implementation the MCP server drives, so the two
  // facades cannot diverge on the cap, the nudge or the refund.
  const askAccounting = createAskAccounting(askMaxQuestions);
  // Session-scoped secret vault, same contract as the MCP server: wizard_ask
  // mints `{secretRef}` for sensitive answers, set_env_values resolves them.
  const secretVault = createSecretVault();

  // Fetch the skill menu at most once per run — the agent calls load_skill_menu
  // 2-3× otherwise, each a fresh HTTP round-trip (profiled slowness).
  let menuPromise: ReturnType<typeof fetchSkillMenu> | undefined;
  const getSkillMenu = () => (menuPromise ??= fetchSkillMenu(skillsBaseUrl));

  const loadSkillMenu = defineTool({
    name: 'load_skill_menu',
    label: 'Load skill menu',
    description:
      'Load available PostHog skills for a category. Returns skill IDs and names. Call this first, then install_skill with the chosen ID.',
    promptSnippet:
      'load_skill_menu(category) — list installable PostHog skills',
    parameters: Type.Object({
      category: Type.String({
        description: 'Skill category, e.g. "integration"',
      }),
    }),
    async execute(_id, args) {
      const menu = await getSkillMenu();
      if (!menu) return text('Error: could not load the skill menu.');
      const skills = menu.categories[args.category] ?? [];
      if (skills.length === 0) {
        return text(`No skills found for category "${args.category}".`);
      }
      logToFile(`[pi] load_skill_menu: ${skills.length} skills`);
      return text(skills.map((s) => `- ${s.id}: ${s.name}`).join('\n'));
    },
  });

  const installSkill = defineTool({
    name: 'install_skill',
    label: 'Install skill',
    description:
      'Download and install a PostHog skill by ID into .claude/skills/<skillId>/. Call load_skill_menu first. Then read the installed SKILL.md and follow it.',
    promptSnippet:
      'install_skill(skillId) — install a skill, then read its SKILL.md',
    parameters: Type.Object({
      skillId: Type.String({ description: 'Skill ID from load_skill_menu' }),
    }),
    async execute(_id, args) {
      const result = await installToolSkill(args.skillId, {
        installDir: workingDirectory,
        skillsBaseUrl,
        matchKeys: ctx.matchKeys?.() ?? {},
        scan: (dir) => scanInstalledSkill(dir, triageProvider),
        scanFile: (file) => scanInstalledSkillFile(file, triageProvider),
      });
      const confirmedPoison =
        (result.kind === 'download-failed' &&
          result.message.startsWith('Poisoned skill detected:')) ||
        (result.kind === 'incomplete' &&
          result.reason.includes('Poisoned skill detected:'));
      if (!confirmedPoison && triageBudgetSpent(triageProvider)) {
        return text(TRIAGE_CAP_MESSAGE);
      }
      if (result.kind === 'incomplete') {
        logToFile(`[pi] install_skill ${args.skillId}: ${result.reason}`);
        return text(incompleteSkillMessage(result.skillId, result.reason));
      }
      if (result.kind !== 'ok') {
        logToFile(`[pi] install_skill ${args.skillId}: ${result.kind}`);
        return text(
          `Error installing skill "${args.skillId}": ${result.kind}. Use load_skill_menu to see valid IDs.`,
        );
      }
      logToFile(`[pi] install_skill ${args.skillId} -> ${result.path}`);
      return text(
        `Installed "${args.skillId}" at ${result.path}. Read ${result.path}/SKILL.md and follow it.`,
      );
    },
  });

  const checkEnvKeys = defineTool({
    name: 'check_env_keys',
    label: 'Check env keys',
    description: CHECK_ENV_KEYS_DESCRIPTION,
    promptSnippet:
      'check_env_keys(keys) — see which .env keys exist, and in which file',
    parameters: Type.Object({
      filePath: Type.Optional(
        Type.String({
          description: CHECK_ENV_KEYS_FILE_PATH_DESCRIPTION,
        }),
      ),
      keys: Type.Array(Type.String(), {
        description: 'Environment variable key names to check',
      }),
    }),
    // `async` with nothing to await, on purpose: it is what turns a thrown
    // error into a rejection. `checkEnvKeys` throws on a filePath that escapes
    // the working directory, and pi wraps `execute` in a plain (non-async)
    // arrow, so without this the throw leaves the tool synchronously instead
    // of arriving as a failed tool call. The scan replaced an awaited read,
    // which is the only reason there is nothing left to await.
    // eslint-disable-next-line @typescript-eslint/require-await
    async execute(_id, args) {
      const results = checkEnvKeysCore(
        workingDirectory,
        args.keys,
        args.filePath,
      );
      return text(JSON.stringify(results, null, 2));
    },
  });

  const setEnvValues = defineTool({
    name: 'set_env_values',
    label: 'Set env values',
    description:
      'Create or update environment variable keys in a .env file (creates the file if missing). Each value is either a literal string or a secret reference `{ "secretRef": "secret:..." }` returned by wizard_ask — refs are resolved locally, so the actual value is written to the file but never returned to the agent.',
    promptSnippet:
      'set_env_values(filePath, values) — write .env keys (never hardcode secrets in source)',
    parameters: Type.Object({
      filePath: Type.String({
        description: ENV_FILE_PATH_DESCRIPTION,
      }),
      values: Type.Record(
        Type.String(),
        Type.Union([Type.String(), Type.Object({ secretRef: Type.String() })]),
        {
          description:
            'Key → (literal string OR { secretRef } pointing to a vaulted secret)',
        },
      ),
    }),
    // Async so a throw arrives as a failed tool call, as in check_env_keys above.
    // eslint-disable-next-line @typescript-eslint/require-await
    async execute(_id, args) {
      const keyRefusal = legacyKeyNameRefusal(
        workingDirectory,
        Object.keys(args.values),
      );
      if (keyRefusal) return text(keyRefusal);
      // Resolve secret refs host-side; the value never reaches the agent.
      const resolution = resolveEnvSecretRefs(args.values, secretVault);
      if (!resolution.ok) {
        return text(
          `Error: secret reference "${resolution.secretRef}" for key "${resolution.key}" is not known to the vault. The ref may have expired, been minted in a different run, or been mistyped.`,
        );
      }
      const target = resolveEnvWriteTarget(
        workingDirectory,
        args.filePath,
        Object.keys(args.values),
      );
      if (!target.ok) {
        logToFile(
          `[pi] set_env_values: skipped linked target ${args.filePath}`,
        );
        analytics.wizardCapture('set_env_values linked target skipped', {});
        return text(target.message);
      }
      const resolved = target.path;
      const templateRefusal = templateEnvWriteRefusal(resolved);
      if (templateRefusal) {
        logToFile(`[pi] set_env_values: refused template target ${resolved}`);
        analytics.wizardCapture('set_env_values template target refused', {
          file_name: path.basename(resolved),
        });
        return text(templateRefusal);
      }
      // Sync like the MCP facade: an await between read and write would lose a parallel task's write.
      const existing = fs.existsSync(resolved)
        ? fs.readFileSync(resolved, 'utf8')
        : '';
      const merged = mergeEnvValues(existing, resolution.values);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      fs.writeFileSync(resolved, merged, 'utf8');
      // Same post-write pass as the MCP facade: a credential file the
      // project does not ignore yet gets committed by the next `git add`.
      ensureGitignoreCoverage(target.gitignorePath, path.basename(resolved));
      logToFile(
        `[pi] set_env_values: ${resolved} keys=${Object.keys(args.values).join(
          ',',
        )}`,
      );
      return text(
        `Wrote ${Object.keys(args.values).length} key(s) to ${args.filePath}.`,
      );
    },
  });

  // ── Audit ledger ────────────────────────────────────────────────────
  // Native mirror of the three MCP audit tools; pi mounts no MCP server, so
  // without these an audit cannot move a check off pending. Descriptions and
  // write semantics come from the shared helpers, so the facades cannot drift.
  const auditLedgerPath = path.join(workingDirectory, AUDIT_CHECKS_FILE);
  const auditMutex = makeMutex();
  const auditStatus = Type.Union(
    AUDIT_STATUSES.map((s) => Type.Literal(s)),
    { description: 'Check outcome' },
  );
  const auditCheck = Type.Object({
    id: Type.String({ description: 'Stable kebab-case check id' }),
    area: Type.String({ description: 'Short group name, e.g. Installation' }),
    label: Type.String({ description: 'Short human name for the check' }),
    status: auditStatus,
    file: Type.Optional(Type.String({ description: 'Optional path:line' })),
    details: Type.Optional(
      Type.String({ description: 'Optional one-line explanation' }),
    ),
  });

  const auditSeedChecks = defineTool({
    name: 'audit_seed_checks',
    label: 'Seed audit checks',
    description: AUDIT_SEED_CHECKS_DESCRIPTION,
    promptSnippet:
      'audit_seed_checks(checks) — write the full pending checklist to the audit ledger',
    parameters: Type.Object({
      checks: Type.Array(auditCheck, {
        description: AUDIT_SEED_CHECKS_PARAM_DESCRIPTION,
      }),
    }),
    execute: (_id, args) =>
      auditMutex(() => {
        const result = seedAuditChecks(
          auditLedgerPath,
          args.checks as AuditCheck[],
        );
        logToFile(`[pi] audit_seed_checks: ${result.message}`);
        return text(result.message);
      }),
  });

  const auditAddChecks = defineTool({
    name: 'audit_add_checks',
    label: 'Add audit checks',
    description: AUDIT_ADD_CHECKS_DESCRIPTION,
    promptSnippet:
      'audit_add_checks(checks) — append runtime-discovered checks to the ledger',
    parameters: Type.Object({
      checks: Type.Array(auditCheck, {
        minItems: 1,
        description: AUDIT_ADD_CHECKS_PARAM_DESCRIPTION,
      }),
    }),
    execute: (_id, args) =>
      auditMutex(() => {
        const result = addAuditChecks(
          auditLedgerPath,
          args.checks as AuditCheck[],
        );
        logToFile(`[pi] audit_add_checks: ${result.message}`);
        return text(result.message);
      }),
  });

  const auditResolveChecks = defineTool({
    name: 'audit_resolve_checks',
    label: 'Resolve audit checks',
    description: AUDIT_RESOLVE_CHECKS_DESCRIPTION,
    promptSnippet:
      'audit_resolve_checks(updates) — patch each check by id as you finish it',
    parameters: Type.Object({
      updates: Type.Array(
        Type.Object({
          id: Type.String({ description: 'Existing check id' }),
          status: auditStatus,
          file: Type.Optional(
            Type.String({ description: 'Optional path:line' }),
          ),
          details: Type.Optional(
            Type.String({ description: 'Optional one-line explanation' }),
          ),
        }),
        { minItems: 1, description: AUDIT_RESOLVE_CHECKS_PARAM_DESCRIPTION },
      ),
    }),
    execute: (_id, args) =>
      auditMutex(() => {
        const result = resolveAuditChecks(
          auditLedgerPath,
          args.updates as Array<{
            id: string;
            status: AuditStatus;
            file?: string;
            details?: string;
          }>,
        );
        logToFile(`[pi] audit_resolve_checks: ${result.message}`);
        return text(result.message);
      }),
  });

  const detectPm = defineTool({
    name: 'detect_package_manager',
    label: 'Detect package manager',
    description:
      "Detect the project's package manager(s). Returns the name and install command for each, and a recommendation. Call this before installing a dependency and follow the recommendation. When the install command takes a package name (such as `npm add` or `pip install`), RUN it via bash with the posthog package. When it takes none (such as `pod install`), make the manifest change the recommendation describes, then run the command as is. The SDK package must end up in the project manifest, or the app will not build.",
    promptSnippet:
      'detect_package_manager() — find the PM and follow its recommendation to add the SDK to the manifest',
    parameters: Type.Object({}),
    async execute() {
      const result = await detectPackageManager(workingDirectory);
      logToFile(
        `[pi] detect_package_manager: ${result.detected.length} detected`,
      );
      return text(JSON.stringify(result, null, 2));
    },
  });

  const hogSetupReference = defineTool({
    name: HOG_SETUP_REFERENCE_TOOL.name,
    label: 'Read the hog setup reference',
    description: HOG_SETUP_REFERENCE_TOOL.description,
    promptSnippet:
      'hog_setup_reference(): the exact posthog.json and AGENTS.md contents, once your work changed PostHog in the project',
    parameters: Type.Object({}),
    execute: () => Promise.resolve(text(HOG_SETUP_REFERENCE_TOOL.text)),
  });

  // Native mirror of the MCP `wizard_ask` tool: same name, schema, and
  // askBridge, so the shared prompt is unchanged.
  const wizardAsk = defineTool({
    name: 'wizard_ask',
    label: 'Ask the user',
    description: WIZARD_ASK_TOOL_DESCRIPTION,
    promptSnippet:
      'wizard_ask(questions, subject) — ask the user structured questions and wait for answers; tag each call with the subject it collects for',
    parameters: Type.Object({
      questions: Type.Array(
        Type.Object({
          id: Type.String({
            description: 'Stable key for the answer in the response map',
          }),
          prompt: Type.String({
            description: 'Question text shown to the user',
          }),
          kind: Type.Optional(
            Type.Union(
              [
                Type.Literal('single'),
                Type.Literal('multi'),
                Type.Literal('text'),
              ],
              { description: WIZARD_ASK_KIND_DESCRIPTION },
            ),
          ),
          options: Type.Optional(
            Type.Array(
              Type.Object({
                label: Type.String(),
                value: Type.String(),
                description: Type.Optional(Type.String()),
              }),
              {
                description:
                  'Required for kind=single|multi; ignored for kind=text',
              },
            ),
          ),
          required: Type.Optional(
            Type.Boolean({ description: 'Defaults to true' }),
          ),
          sensitive: Type.Optional(
            Type.Boolean({
              description: WIZARD_ASK_SENSITIVE_DESCRIPTION,
            }),
          ),
        }),
        { minItems: 1, maxItems: ASK_MAX_QUESTIONS_PER_CALL },
      ),
      subject: Type.Optional(
        Type.String({ description: WIZARD_ASK_SUBJECT_DESCRIPTION }),
      ),
    }),
    async execute(_id, args) {
      if (!askBridge) {
        return text(
          'Error: wizard_ask is not available in this environment (CI / non-interactive). Proceed with sensible defaults or emit [ABORT] requirements-incomplete.',
        );
      }

      const cap = askAccounting.evaluate(args.subject);
      if (cap.kind === 'capped') {
        const { callCount } = askAccounting.snapshot();
        logToFile(
          `[pi] wizard_ask capped: reason=${cap.reason} count=${callCount} subject=${cap.subject} run=${cap.subjectRunLength}`,
        );
        analytics.wizardCapture('wizard_ask capped', {
          reason: cap.reason,
          call_count: callCount,
          max_questions: askMaxQuestions,
          subject: cap.subject,
          subject_run_length: cap.subjectRunLength,
        });
        return text(cap.message);
      }

      // A question with no kind takes the one its options imply, so the
      // overlay always has an input to render. See resolveAskQuestionKinds.
      const questions = resolveAskQuestionKinds(args.questions);

      // The schema can't enforce per-kind requirements or unique ids.
      const ids = new Set<string>();
      for (const q of questions) {
        if ((q.kind === 'single' || q.kind === 'multi') && !q.options?.length) {
          return text(
            `Error: question "${q.id}" has kind="${q.kind}" but no options. Provide at least one { label, value }, or use kind="text".`,
          );
        }
        if (q.sensitive && q.kind !== 'text') {
          return text(
            `Error: question "${q.id}" sets sensitive=true but kind="${q.kind}". Only kind="text" answers can be sensitive.`,
          );
        }
        if (ids.has(q.id)) {
          return text(
            `Error: duplicate question id "${q.id}". Each question needs a unique id.`,
          );
        }
        ids.add(q.id);
      }

      // Optimistically take the slot; refund it on a cancellation or a bridge
      // error so a declined/failed ask doesn't burn the budget for later ones.
      askAccounting.record(args.subject);
      // Block Write/Edit for as long as the overlay is open, so the agent can't
      // mutate files while it's waiting on the user's answer.
      onAskPendingChange?.(true);
      try {
        const { answers, timedOut } = await askBridge.request({
          questions,
          subject: normaliseAskSubject(args.subject),
        });
        if (isFullyCancelled(answers)) askAccounting.refund(args.subject);
        // Sensitive answers go to the vault; the agent sees an opaque ref
        // (same contract as the MCP wizard_ask).
        const sanitised = vaultSensitiveAnswers(
          questions,
          answers,
          secretVault,
        );
        // State an uncollected field as an outcome rather than leaving the
        // agent to recognise a sentinel answer value (same as the MCP facade).
        const cancelled = describeAskCancellation(sanitised, timedOut);
        logToFile(
          `[pi] wizard_ask: resolved ${
            Object.keys(answers).length
          } answer(s) for ${args.questions.length} question(s)${
            cancelled ? `, cancelled: ${cancelled.reason}` : ''
          }`,
        );
        return text(
          JSON.stringify(
            { answers: sanitised, ...(cancelled ? { cancelled } : {}) },
            null,
            2,
          ),
        );
      } catch (err) {
        askAccounting.refund(args.subject);
        const message = err instanceof Error ? err.message : String(err);
        logToFile(`[pi] wizard_ask: error: ${message}`);
        return text(`Error: wizard_ask failed: ${message}`);
      } finally {
        onAskPendingChange?.(false);
      }
    },
  });

  // Native mirror of the MCP `publish_handoff` tool (shared description, so no drift).
  const publishHandoffTool = defineTool({
    name: PUBLISH_HANDOFF_TOOL_NAME,
    label: 'Publish handoff',
    description: PUBLISH_HANDOFF_DESCRIPTION,
    promptSnippet:
      'publish_handoff(content) — publish the full report markdown to the wizard session',
    parameters: Type.Object({
      content: Type.String({
        description: PUBLISH_HANDOFF_CONTENT_DESCRIPTION,
      }),
    }),
    async execute(_id, args) {
      const result = await publishHandoff(args.content, ctx.emit, {
        taskAgent: ctx.taskAgent,
        programId: ctx.programId,
        handoffNotebook: ctx.handoffNotebook,
        appendix: ctx.handoffAppendix,
      });
      logToFile(`[pi] publish_handoff: ${result.message}`);
      return text(result.message);
    },
  });

  // Native mirror of the MCP `publish_program_result` tool (shared description, so no drift).
  const publishProgramResultTool = defineTool({
    name: PUBLISH_PROGRAM_RESULT_TOOL_NAME,
    label: 'Publish result',
    description: PUBLISH_PROGRAM_RESULT_DESCRIPTION,
    promptSnippet:
      'publish_program_result(result) — publish the machine-readable run result to the host',
    parameters: Type.Object({
      result: Type.Unknown({
        description: PUBLISH_PROGRAM_RESULT_PARAM_DESCRIPTION,
      }),
    }),
    execute(_id, args) {
      const result = publishProgramResult(args.result, {
        taskAgent: ctx.taskAgent,
      });
      logToFile(`[pi] publish_program_result: ${result.message}`);
      return Promise.resolve(text(result.message));
    },
  });

  let hasConnectSourcesRun = false;
  const connectSourcesTool = defineTool({
    name: CONNECT_SOURCES_TOOL_NAME,
    label: 'Connect sources',
    description: CONNECT_SOURCES_DESCRIPTION,
    promptSnippet:
      'connect_sources(kinds) — show the user the PostHog connect page for each warehouse source kind',
    parameters: Type.Object({
      kinds: Type.Array(Type.String(), {
        minItems: 1,
        maxItems: MAX_CONNECT_SOURCE_KINDS,
        uniqueItems: true,
        description: CONNECT_SOURCES_KINDS_DESCRIPTION,
      }),
    }),
    async execute(_id, args, signal) {
      const refusal = connectSourcesRefusal(args.kinds);
      if (refusal) return text(refusal);
      if (hasConnectSourcesRun) {
        return text(
          'Error: the connect screen was already shown; do not call connect_sources again.',
        );
      }
      const outcome = await connectSources(args.kinds, {
        answerer: ctx.connectSources,
        signal,
      });
      hasConnectSourcesRun = outcome.sources.length > 0;
      logToFile(`[pi] connect_sources: ${outcome.outcome}`);
      return text(JSON.stringify(outcome, null, 2));
    },
  });

  const tools = [
    loadSkillMenu,
    installSkill,
    checkEnvKeys,
    setEnvValues,
    detectPm,
    hogSetupReference,
    // Parallel: the mutex serializes the writes, so a subagent fan-out is safe.
    withMode(auditSeedChecks, 'parallel'),
    withMode(auditAddChecks, 'parallel'),
    withMode(auditResolveChecks, 'parallel'),
    // Sequential: it publishes the run's handoff.
    withMode(publishHandoffTool, 'sequential'),
  ];
  // Opt-in: only a program or task whose allow list names it writes the result file.
  if (allowsPublishProgramResult(ctx.allowedTools)) {
    tools.push(withMode(publishProgramResultTool, 'sequential'));
  }
  // Opt-in, and sequential: it changes the machine and this run's PATH.
  if (allowsInstallHog(ctx.allowedTools, ctx.deniedTools)) {
    // Native mirror of the MCP `install_hog` tool (shared description, so no drift).
    const installHogTool = defineTool({
      name: INSTALL_HOG_TOOL_NAME,
      label: 'Install hog',
      description: INSTALL_HOG_TOOL_DESCRIPTION,
      promptSnippet:
        'install_hog() - install the PostHog command line; the Wizard asks the person first',
      parameters: Type.Object({}),
      async execute() {
        const result = await installHog(workingDirectory, askBridge);
        logToFile(`[pi] install_hog: ${result.status}`);
        return text(JSON.stringify(result, null, 2));
      },
    });
    tools.push(withMode(installHogTool, 'sequential'));
  }
  if (allowsConnectSources(ctx.allowedTools)) {
    tools.push(withMode(connectSourcesTool, 'sequential'));
  }
  // Register wizard_ask only when the program allows it. posthog-integration
  // disallows it (runs without structured user input); self-driving keeps it.
  // Sequential: the ask bridge holds a single in-flight question slot, so a
  // batched turn must never dispatch two asks (or an ask + a write) at once.
  const askDisallowed =
    ctx.disallowedTools?.includes(WIZARD_TOOL_NAMES.wizardAsk) ?? false;
  if (!askDisallowed) tools.push(withMode(wizardAsk, 'sequential'));
  return tools;
}
