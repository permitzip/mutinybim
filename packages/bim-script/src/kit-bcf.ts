// SPDX-License-Identifier: Apache-2.0
import { bcfTopicPlans, QUESTION_ANSWER_KIND, QUESTION_KIND, QUESTION_REPLY_KIND, type BcfTopicPlan } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import { ScriptReadError, sliceHoldsAll } from "./slice";
import { onWorking, sliceOf } from "./working";

/**
 * The script side of BCF 3.0 export (`documents.bcfTopics`, `documents.exportModel`
 * format `"bcf"`). The topics are the kernel's (`bcfTopicPlans`); the file is
 * written by the host through the `bcf` export target.
 */

/** Everything a topic reads: questions, their answers and replies, and the views a question names. */
const BCF_KINDS = [QUESTION_KIND, QUESTION_ANSWER_KIND, QUESTION_REPLY_KIND, "view"] as const;

/** Refuses a partial slice that could leave a question, an answer, a reply or a saved view out of a topic unseen. */
export function requireBcfReads(ctx: ScriptContext, helper: string): void {
  const slice = sliceOf(ctx);
  if (!slice) return;
  const missing = BCF_KINDS.filter((kind) => !sliceHoldsAll(slice, kind));
  if (missing.length > 0) {
    throw new ScriptReadError(`${helper} reads every question with its answers, replies and saved views. Add ${missing.map((k) => `"${k}"`).join(", ")} to reads.kinds (or read all) and run the script again.`);
  }
}

/**
 * The questions a `bcf` export request carries, checked against the working
 * model now so the preview refuses what the file would: undefined for every
 * question, else each named question's id (a number is resolved to its id, so
 * renumbering after approval can't change what is sent).
 */
export function bcfQuestionsForExport(ctx: ScriptContext, questions: readonly string[] | undefined): readonly string[] | undefined {
  if (questions !== undefined && !Array.isArray(questions)) throw new ScriptRunError("questions is a list of question ids or numbers.");
  requireBcfReads(ctx, "documents.exportModel (bcf)");
  return onWorking(ctx, "documents.exportModel", (model) => {
    let plans;
    try {
      plans = bcfTopicPlans(model, questions === undefined ? {} : { questions });
    } catch (err) {
      throw new ScriptRunError(err instanceof Error ? err.message : String(err));
    }
    if (plans.length === 0) throw new ScriptRunError("This model has no questions, so there is no BCF topic to write. Ask one first (documents.addQuestion).");
    return questions === undefined ? undefined : plans.map((p) => p.questionId);
  });
}

/**
 * A partial read can't tell a deleted subject from one it didn't read, so it
 * refuses rather than call an unread element "no longer in the model". The
 * written file is unaffected: the host writes it from the saved model.
 */
export function requireReadSubjects(ctx: ScriptContext, plans: readonly BcfTopicPlan[], helper: string): readonly BcfTopicPlan[] {
  const slice = sliceOf(ctx);
  if (!slice || slice.complete || slice.reads.all) return plans;
  const unsure = [...new Set(plans.flatMap((p) => p.missingElementIds))];
  if (unsure.length === 0) return plans;
  const shown = unsure.slice(0, 12).join(", ") + (unsure.length > 12 ? ` and ${unsure.length - 12} more` : "");
  throw new ScriptReadError(`${helper} can't tell whether these subject elements were deleted or only not read: ${shown}. Read all (reads: { all: true }) or add their ids to reads.ids, and run the script again.`);
}
