// SPDX-License-Identifier: Apache-2.0
import { bcfTopicPlans, type BcfTopicPlan } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import { ScriptReadError } from "./slice";
import { checkBcfRead } from "./bcf-reads";
import { onWorking, sliceOf } from "./working";

/**
 * The script side of BCF 3.0 export (`documents.bcfTopics`, `documents.exportModel`
 * format `"bcf"`). The topics are the kernel's (`bcfTopicPlans`); the file is
 * written by the host through the `bcf` export target.
 */

export function requireBcfReads(ctx: ScriptContext, helper: string): void {
  const slice = sliceOf(ctx);
  if (slice) checkBcfRead(slice, helper);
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
    requireReadSubjects(ctx, plans, "documents.exportModel (bcf)");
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
