/** The Decisions judgment service: a program's questions about the code, and Decisions as a trait source. */
export type {
  DecisionAnswer,
  DecisionQuestionSpec,
  DecisionsResult,
  DecisionsTransport,
} from './types';
export {
  DECISIONS_KEY,
  DECISIONS_USE_KEY,
  decisionsSwitchedOff,
  decisionsTransport,
  getDecisions,
  getDecisionsUse,
  runDecisionSpecs,
  runProgramDecisions,
  summarizeAnswers,
} from './service';
export { askDecisions, chunk, DECISIONS_MAX_QUESTIONS_PER_CALL } from './ask';
export { DECISIONS_MODEL } from '@shared/decisions';
export { previewRequests, toClassifierQuestion } from './classifier';
export {
  renderDecisionInput,
  renderDecisionState,
  renderFileTree,
  type DecisionState,
} from './input';
export {
  integrationFromChoice,
  NO_FRAMEWORK,
  routeIntegration,
} from './framework';
export { QUESTIONS, type QuestionKey } from './questions';
export {
  decisionTraitWrites,
  rankProjectsWithDecisions,
  runDecisionsSource,
  type DecisionsSourceContext,
  type RankOutcome,
} from './traits';
export { choice, defineQuestions, predicate } from './builders';
export { judgeProjects, type JudgedProjects } from './projects';
