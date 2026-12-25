import { z } from 'zod';

export const GITHUB_REPOSITORY_STATES = [
  'connected',
  'missing',
  'unknown',
] as const;

export type GithubRepositoryState = (typeof GITHUB_REPOSITORY_STATES)[number];

const QuickSetupSourceSchema = z.object({
  source_product: z.string(),
  source_type: z.string(),
  label: z.string(),
});

const QuickSetupScoutSchema = z.object({
  skill_name: z.string(),
  display_name: z.string(),
});

const QuickSetupSuggestionSchema = z
  .object({
    id: z.string(),
    // A kind added later must not fail the whole plan.
    kind: z.string(),
    skill_name: z.string(),
    title: z.string(),
    description: z.string(),
    why_here: z.string().nullish(),
  })
  .passthrough();

export const QuickSetupPlanSchema = z.object({
  completed: z.boolean(),
  // An unrecognized state is read as unknown, which lets the apply call decide.
  github_repository: z.enum(GITHUB_REPOSITORY_STATES).catch('unknown'),
  ai_data_processing_approved: z.boolean(),
  billing_pause_detail: z.string().nullable(),
  sources: z.array(QuickSetupSourceSchema),
  scouts: z.array(QuickSetupScoutSchema),
  suggestions: z.array(QuickSetupSuggestionSchema),
  automatic_implementation_default: z.boolean(),
});

export type QuickSetupPlan = z.infer<typeof QuickSetupPlanSchema>;
export type QuickSetupSuggestion = z.infer<typeof QuickSetupSuggestionSchema>;

const FirstReportSchema = z.object({ status: z.string() }).passthrough();

export const QuickSetupStateSchema = z
  .object({
    completed_at: z.string().nullable(),
    first_report: FirstReportSchema.nullable(),
  })
  .passthrough();

export type QuickSetupState = z.infer<typeof QuickSetupStateSchema>;

export type QuickSetupApplyBody = {
  automatic_implementation: boolean;
  suggestion_ids?: string[];
};
