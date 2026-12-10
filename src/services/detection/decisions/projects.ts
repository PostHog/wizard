/**
 * Project detection through the judgment service: the same report the agent
 * scan returns (`AgenticDetectionReport`), from one Decisions call over the
 * decisions scan instead of an agent run. Candidate apps are the folders that hold a
 * manifest; the model classifies each into the caller's targets and picks the
 * main one. Whether PostHog is installed is a package lookup, not a judgment.
 */

import { redactSecretLines } from '@agent';
import type { ErrorCode } from '@shared/errors';
import { logToFile } from '@utils/debug';
import type { ProgramSession } from '@programs/program-contract';
import type {
  AgenticDetectionReport,
  AgenticProject,
  DetectTarget,
} from '../agentic';
import { getRepoFiles } from '../../project-discovery/discover';
import { POSTHOG_SDK, sdksIn } from '../../project-discovery/traits/sdks';
import { manifestDirs, type RepoFiles } from '../../project-discovery/walk';
import { askDecisions, DECISIONS_MAX_QUESTIONS_PER_CALL } from './ask';
import {
  NOT_A_TARGET,
  QUESTIONS,
  PRIMARY_APP,
  primaryAppQuestion,
  projectTargetName,
  projectTargetQuestion,
} from './questions';
import { renderDecisionState } from './input';
import { resolveTransport } from './service';
import type { DecisionQuestionSpec, DecisionsTransport } from './types';

/** Folders classified in one call: what the gateway takes, less the two fixed questions. */
export const MAX_CANDIDATES = DECISIONS_MAX_QUESTIONS_PER_CALL - 2;
/** A target or main-app answer below this probability isn't acted on. */
export const PROJECT_CONFIDENCE = 0.6;

export type JudgedProjects = {
  report: AgenticDetectionReport;
  /** The probability of each listed project's target, by project path. */
  confidence: Record<string, number>;
  /** Every listed project's target, and the main app when asked for, cleared {@link PROJECT_CONFIDENCE}. */
  confident: boolean;
  /** The probability that each candidate is the main app, by path. Empty when the main app was not asked. */
  mainAppOdds: Record<string, number>;
};

export type JudgeProjectsOptions = {
  targets: readonly DetectTarget[];
  /** The program the call bills to. */
  programId: string;
  purpose?: string;
  recommend?: boolean;
  /** Folders judged before the others, so the cap leaves out packages, not apps. */
  first?: readonly string[];
  fetchImpl?: typeof fetch;
  /** Where a failed call's reason goes. Defaults to the log file. */
  onError?: (message: string) => void;
};

/** Whether a manifest in `dir` (not a subfolder) declares a PostHog SDK. */
function hasPostHogIn(scan: RepoFiles, dir: string): boolean {
  return scan.manifests.some(
    (m) => m.dir === dir && sdksIn(m.packages).includes(POSTHOG_SDK),
  );
}

/** A judgment of the repo, or null and the refusal's code when the mint refused the run's gateway token. */
export type ProjectJudging = {
  judged: JudgedProjects | null;
  mintRefused?: ErrorCode;
};

/** Each walk's judgment by what was asked of it, so the trait source and the agent scan's comparison share one call. */
const JUDGED = new WeakMap<RepoFiles, Map<string, Promise<ProjectJudging>>>();

/**
 * Classify the repo's candidate apps. Returns null when the call can't be made
 * or fails; the caller then keeps its agent scan. `scan` is the walk to judge,
 * the run directory's by default. The same question of the same walk is asked
 * once per run.
 */
export async function detectProjectsWithDecisions(
  session: ProgramSession,
  options: JudgeProjectsOptions,
  scan: RepoFiles = getRepoFiles(session),
): Promise<JudgedProjects | null> {
  return (await judgeRepoProjects(session, options, scan)).judged;
}

/** {@link detectProjectsWithDecisions}, and whether the mint refused the token, so nothing was asked. */
export function judgeRepoProjects(
  session: ProgramSession,
  options: JudgeProjectsOptions,
  scan: RepoFiles = getRepoFiles(session),
): Promise<ProjectJudging> {
  const asked = JSON.stringify([
    options.programId,
    options.targets.map((target) => target.id),
    options.purpose ?? null,
    options.recommend ?? false,
    options.first ?? [],
  ]);
  const known = JUDGED.get(scan) ?? new Map();
  JUDGED.set(scan, known);
  const kept = known.get(asked);
  // A stand-in network function is a test's; it always asks.
  if (kept && !options.fetchImpl) return kept;
  const judging = (async (): Promise<ProjectJudging> => {
    const { transport, mintRefused } = await resolveTransport(
      session,
      options.programId,
    );
    if (!transport)
      return { judged: null, ...(mintRefused && { mintRefused }) };
    return { judged: await judgeProjects(scan, transport, options) };
  })();
  known.set(asked, judging);
  // A call that gave no answer is asked again next time.
  void judging.then(
    ({ judged }) => judged ?? known.delete(asked),
    () => known.delete(asked),
  );
  return judging;
}

/** The candidate folders whose path the secret filter leaves alone. Rejects when the filter can't load. */
async function withoutFlaggedPaths(dirs: readonly string[]): Promise<string[]> {
  const { text, redactedLines } = await redactSecretLines(dirs.join('\n'));
  if (redactedLines === 0) return [...dirs];
  const lines = text.split('\n');
  return dirs.filter((dir, index) => lines[index] === dir);
}

/** {@link detectProjectsWithDecisions} for a scan and transport the caller holds. */
export async function judgeProjects(
  scan: RepoFiles,
  transport: DecisionsTransport,
  options: Omit<JudgeProjectsOptions, 'programId'>,
): Promise<JudgedProjects | null> {
  const { targets, recommend = false } = options;
  const purpose = options.purpose ?? 'set up a PostHog integration';

  // A folder's path goes into its question and into the main-app choices, which
  // the summary's secret filter never reads. A flagged path is left out.
  const dirs = manifestDirs(scan);
  const first = new Set(options.first ?? []);
  const ordered = [
    ...dirs.filter((dir) => first.has(dir)),
    ...dirs.filter((dir) => !first.has(dir)),
  ];
  let candidates: string[];
  try {
    candidates = await withoutFlaggedPaths(ordered.slice(0, MAX_CANDIDATES));
  } catch (error) {
    (options.onError ?? logToFile)(
      `[decisions] secret scanner unavailable, nothing sent: ${String(error)}`,
    );
    return null;
  }
  if (candidates.length === 0) candidates.push('.');

  // The API rejects a choice with fewer than two values; one folder needs no pick.
  const askPrimary = recommend && candidates.length > 1;
  const specs: DecisionQuestionSpec[] = [
    ...candidates.map((dir, i) =>
      projectTargetQuestion(i, dir, targets, purpose),
    ),
    QUESTIONS.is_monorepo,
    ...(askPrimary ? [primaryAppQuestion(candidates)] : []),
  ];

  const result = await askDecisions(renderDecisionState(scan), specs, {
    transport,
    fetchImpl: options.fetchImpl,
  });
  if (result.error && Object.keys(result.answers).length === 0) {
    (options.onError ?? logToFile)(
      `[decisions] project detection failed: ${result.error}`,
    );
    return null;
  }

  const projects: AgenticProject[] = [];
  const confidence: Record<string, number> = {};
  let confident = true;
  for (const [i, dir] of candidates.entries()) {
    const answer = result.answers[projectTargetName(i)];
    if (answer?.kind !== 'choice' || answer.choice === NOT_A_TARGET) continue;
    const target = targets.find((t) => t.id === answer.choice);
    if (!target) continue;
    if (answer.probability < PROJECT_CONFIDENCE) confident = false;
    confidence[dir] = answer.probability;
    projects.push({
      path: dir,
      framework: target.name,
      targetId: target.id,
      hasPostHog: hasPostHogIn(scan, dir),
    });
  }

  let mainAppOdds: Record<string, number> = {};
  if (recommend) {
    const primary = result.answers[PRIMARY_APP];
    if (primary?.kind === 'choice') mainAppOdds = { ...primary.probabilities };
    const pick =
      candidates.length === 1
        ? projects[0]
        : primary?.kind === 'choice' &&
          primary.probability >= PROJECT_CONFIDENCE
        ? projects.find((p) => p.path === primary.choice)
        : undefined;
    if (!pick) confident = false;
    for (const project of projects) project.recommended = project === pick;
    // The picker lists the recommended project first, as the agent scan's report does.
    projects.sort((a, b) => Number(b.recommended) - Number(a.recommended));
  }

  const monorepo = result.answers[QUESTIONS.is_monorepo.name];
  const repoType =
    projects.length > 1 ||
    (monorepo?.kind === 'predicate' && monorepo.probability >= 0.5)
      ? 'monorepo'
      : 'single';
  if (recommend)
    logToFile(
      `[decisions] main app: ${describeMainApp(mainAppOdds, projects)}`,
    );
  return {
    report: { repoType, projects },
    confidence,
    confident: confident && projects.length > 0,
    mainAppOdds,
  };
}

/** One log line: the main app picked, or why none was, then the likeliest others. */
export function describeMainApp(
  odds: Record<string, number>,
  projects: readonly AgenticProject[],
): string {
  const ranked = Object.entries(odds).sort(([, a], [, b]) => b - a);
  const picked = projects.find((project) => project.recommended)?.path;
  const head = picked
    ? `${picked} (${(odds[picked] ?? 1).toFixed(2)})`
    : ranked.length === 0
    ? 'not asked'
    : `none at or above ${PROJECT_CONFIDENCE}`;
  const others = ranked
    .filter(([projectPath]) => projectPath !== picked)
    .slice(0, 4)
    .map(([projectPath, odd]) => `${projectPath} ${odd.toFixed(2)}`);
  const rest = ranked.length - (picked ? 1 : 0) - others.length;
  return [head, ...others, ...(rest > 0 ? [`${rest} more`] : [])].join(' · ');
}

/** Flat comparison of two reports for the shadow log. */
export function compareProjectReports(
  agent: AgenticDetectionReport,
  judged: AgenticDetectionReport,
): Record<string, string | number | boolean | null> {
  const key = (p: AgenticProject) => `${p.path}=${p.targetId ?? 'none'}`;
  const agentKeys = new Set(agent.projects.map(key));
  const judgedKeys = new Set(judged.projects.map(key));
  const shared = [...agentKeys].filter((k) => judgedKeys.has(k)).length;
  const recommended = (r: AgenticDetectionReport) =>
    r.projects.find((p) => p.recommended)?.path ?? null;
  return {
    agent_projects: agent.projects.length,
    decisions_projects: judged.projects.length,
    matching_projects: shared,
    projects_agree:
      shared === agentKeys.size && agentKeys.size === judgedKeys.size,
    agent_recommended: recommended(agent),
    decisions_recommended: recommended(judged),
    repo_type_agree: agent.repoType === judged.repoType,
  };
}
