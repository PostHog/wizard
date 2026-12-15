/** The Decisions judgment service's contract: what a program declares, and what it reads back. */

import type { DecisionAnswer } from '@shared/decisions';

export type {
  DecisionAnswer,
  DecisionQuestionSpec,
  DecisionsTransport,
} from '@shared/decisions';

/** What the service stores for the run, under `DECISIONS_KEY`. */
export type DecisionsResult = {
  /** Answers by question name. A refused or lost question is absent. */
  answers: Record<string, DecisionAnswer>;
  /** Asked but not answered. */
  unanswered: string[];
  model: string;
  durationMs: number;
  inputTokens: number;
  /** Lines of the input dropped by secret and PII redaction. */
  redactedLines: number;
  /** Set when the call failed; `answers` is then empty. */
  error?: string;
};
