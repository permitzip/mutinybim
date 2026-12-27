// SPDX-License-Identifier: Apache-2.0
import { QUESTION_ANSWER_KIND, QUESTION_KIND, QUESTION_REPLY_KIND } from "@permitzip/bim-kernel";
import { ScriptReadError, sliceHoldsAll, type ModelSlice } from "./slice";

/** Both the documents helper and the underlying export request need the
 * full discussion and its drawing references, even for one topic. */
const BCF_KINDS = [QUESTION_KIND, QUESTION_ANSWER_KIND, QUESTION_REPLY_KIND, "view", "sheet"] as const;

export function checkBcfRead(slice: ModelSlice, helper: string): void {
  if (slice.areaOnly) throw new ScriptReadError(`${helper} needs the entire model. Run it again without a level or zone.`);
  const missing = BCF_KINDS.filter((kind) => !sliceHoldsAll(slice, kind));
  if (missing.length > 0) {
    throw new ScriptReadError(`${helper} reads every question with its answers, replies, saved views and sheets. Add ${missing.map((k) => `"${k}"`).join(", ")} to reads.kinds (or read all) and run the script again.`);
  }
}
