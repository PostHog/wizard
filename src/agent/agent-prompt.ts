/**
 * Agent prompt assembly.
 *
 * Four sections, always in this order:
 *   1. Default project prompt — credentials, base context, and detected facts (always included)
 *   2. Custom prompt — additional program-specific instructions (if set)
 *   3. Skill prompt — "follow SKILL.md" instructions (if a skill was installed)
 *   4. SDK trait skill reference — declared SDK major SKILL.md paths (if SDK trait skills were installed)
 */

import type { AgentRunDefinition } from './runner/shared/types';
import type { HostResolution } from '@shared/host-resolution';
import { detectedFacts, sdkSkillReference } from './agent-prompt-loader';
import { readPromptFrontmatter } from './prompt-frontmatter';

/**
 * Values available to prompt builders after OAuth completes.
 */
export interface PromptContext {
  projectId: number;
  projectApiKey: string;
  host: HostResolution;
  /** Set when skillId was provided and the skill was installed successfully. */
  skillPath?: string;
  /** The SKILL.md of each trait skill installed for the declared SDK major. */
  sdkSkillPaths?: readonly string[];
  /** Detected facts about the project, one line each. */
  facts?: readonly string[];
  /**
   * Org-level AI consent (`is_ai_data_processing_approved`) read from the
   * `/api/users/@me/` payload at auth time. `null` = unknown (older orgs,
   * or the user fetch failed). Lets prompts pre-resolve consent state so
   * agents only ask the user when it is actually off or unknown.
   */
  orgAiDataProcessingApproved?: boolean | null;
  /**
   * Team product opt-ins from the `/api/projects/:id/` payload at auth
   * time. Project-level truth for "is this product enabled" — products
   * can be instrumented from other repos or the snippet, so repo-local
   * evidence must never rule them out. `null` field = unknown.
   */
  teamProductOptIns?: {
    sessionReplay?: boolean | null;
    exceptionAutocapture?: boolean | null;
    surveys?: boolean | null;
  } | null;
}

function defaultProjectPrompt(ctx: PromptContext): string {
  return `You have access to the PostHog MCP server.

Project context:
- PostHog Project ID: ${ctx.projectId}
- PostHog public token: ${ctx.projectApiKey}
- PostHog Host: ${ctx.host.apiHost}`;
}

function skillPrompt(skillPath: string, reportFile: string): string {
  return `A PostHog skill has been installed at ${skillPath}/. Read ${skillPath}/SKILL.md and follow its instructions completely.

After completing the skill workflow, write a brief markdown report to ./${reportFile} summarizing:
- What changes were made to the project
- Which files were modified or created
- Any manual steps the user should take next

Important: You must read a file immediately before attempting to write it, even if you have previously read it; failure to do so will cause a tool failure.`;
}

/** A closing task's queue entry, from its frontmatter. */
export function closingTaskEntry(text: string): {
  type: string;
  label: string;
} {
  const { fields } = readPromptFrontmatter(text);
  const type = String(fields.type);
  return { type, label: String(fields.label ?? type) };
}

/** The closing tasks as a linear prompt's last steps. A linear prompt names no app URL, so the steps get it here. */
function closingSteps(tasks: readonly string[], ctx: PromptContext): string {
  const steps = tasks.map((text) => readPromptFrontmatter(text).body);
  return [
    `When the rest of the work is done, before you write the report, do these last steps. The PostHog app URL is ${ctx.host.appHost}.`,
    ...steps,
  ].join('\n\n');
}

/**
 * Assemble the final agent prompt from the program's run config.
 */
export function assemblePrompt(
  runDef: AgentRunDefinition,
  ctx: PromptContext,
  closingTasks: readonly string[] = [],
): string {
  const parts: string[] = [];

  // Always include the default project prompt, with any detected facts
  parts.push(defaultProjectPrompt(ctx) + detectedFacts(ctx.facts));

  // Additional program-specific instructions
  if (runDef.customPrompt) {
    parts.push(runDef.customPrompt(ctx));
  }

  if (closingTasks.length) {
    parts.push(closingSteps(closingTasks, ctx));
  }

  // Skill prompt (appended when a skill was pre-installed)
  if (ctx.skillPath) {
    parts.push(skillPrompt(ctx.skillPath, runDef.reportFile));
  }

  const sdkNote = sdkSkillReference(ctx.sdkSkillPaths);
  if (sdkNote) {
    parts.push(sdkNote);
  }

  return parts.join('\n\n');
}
