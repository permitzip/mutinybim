// SPDX-License-Identifier: Apache-2.0
import { asElementId, type Actor } from "@permitzip/bim-kernel";
import type { Sequencer } from "../sequencer";

export interface QuestionAnswer {
  readonly questionId: string;
  readonly answer: string;
  /** The question as the decision quoted it. A question reworded since is left alone. */
  readonly expectedQuestionText?: string;
  readonly actor: Actor;
}

export type QuestionAnswered = { readonly ok: boolean; readonly alreadyAnswered?: boolean; readonly existingAnswer?: string; readonly reason?: string };

/** Records a confirmed decision as the answer to its question, on the branch that asked it. */
export async function answerQuestion(sequencer: Sequencer, input: QuestionAnswer): Promise<QuestionAnswered> {
  const head = await sequencer.head();
  const question = head.elements[input.questionId];
  if (question?.kind !== "question") return { ok: false, reason: `Question "${input.questionId}" was not found.` };
  if (input.expectedQuestionText !== undefined && question.text.trim() !== input.expectedQuestionText.trim()) {
    return { ok: false, reason: `Question "${input.questionId}" text changed since this decision was proposed. Propose an updated decision against the current question.` };
  }
  if (question.status === "answered") {
    return { ok: false, alreadyAnswered: true, ...(question.answer ? { existingAnswer: question.answer } : {}), reason: `Question "${input.questionId}" is already answered.` };
  }
  const outcome = await sequencer.submit({
    idempotencyKey: `coord-answer-${input.questionId}-${globalThis.crypto.randomUUID()}`,
    baseRevision: head.revision,
    actor: input.actor,
    command: { type: "answer_question", questionId: asElementId(input.questionId), answer: input.answer, at: new Date().toISOString() },
  });
  return outcome.status === "committed" ? { ok: true } : { ok: false, reason: outcome.error.message };
}
