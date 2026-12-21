/** Decisions catalog adapters over `@shared/decisions`'s gateway classifier transport. */

import type {
  ClassifierAnswer,
  ClassifierQuestion,
  ClassifierResult,
} from '@earendil-works/pi-ai';
import {
  classifyContext,
  type ClassifyOptions,
  type DecisionsTransport,
} from '@shared/decisions';
import type { DecisionAnswer, DecisionQuestionSpec } from './types';

/** A catalog question in pi-ai's shape. Yes/no questions get plain yes/no criteria. */
export function toClassifierQuestion(
  spec: DecisionQuestionSpec,
): ClassifierQuestion {
  if (spec.kind === 'predicate') {
    return {
      type: 'bool',
      instructions: spec.instructions,
      criteria: { true: 'Yes', false: 'No' },
    };
  }
  return {
    type: 'choice',
    instructions: spec.instructions,
    criteria: Object.fromEntries(
      Object.entries(spec.choices ?? {}).map(([value, description]) => [
        value,
        description ?? value,
      ]),
    ),
  };
}

/** pi-ai's answer in the service's shape; null for a kind the catalog doesn't ask. */
export function toDecisionAnswer(
  answer: ClassifierAnswer,
): DecisionAnswer | null {
  if (answer.type === 'bool') {
    return { kind: 'predicate', probability: answer.probability };
  }
  if (answer.type === 'choice') {
    return {
      kind: 'choice',
      choice: answer.choice,
      probability: answer.probabilities[answer.choice] ?? answer.confidence,
      probabilities: answer.probabilities,
    };
  }
  return null;
}

/** One classifier call for catalog questions. Never throws: a failure comes back as `stopReason: 'error'`. */
export function classifyQuestions(
  state: Readonly<Record<string, string>>,
  specs: readonly DecisionQuestionSpec[],
  options: ClassifyOptions,
): Promise<ClassifierResult> {
  return classifyContext(
    {
      state: { ...state },
      questions: Object.fromEntries(
        specs.map((spec) => [spec.name, toClassifierQuestion(spec)]),
      ),
    },
    options,
  );
}

/** The request bodies `specs` would send, one per call, built by pi-ai without sending anything. */
export async function previewRequests(
  state: Readonly<Record<string, string>>,
  batches: readonly (readonly DecisionQuestionSpec[])[],
  transport: DecisionsTransport,
): Promise<unknown[]> {
  const bodies: unknown[] = [];
  for (const specs of batches) {
    await classifyQuestions(state, specs, {
      transport,
      maxRetries: 0,
      onPayload: (payload) => {
        bodies.push(payload);
        // Stops the request before it's sent.
        throw new Error('preview');
      },
    });
  }
  return bodies;
}
