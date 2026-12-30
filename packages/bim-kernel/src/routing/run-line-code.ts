import { peerReads } from "../elements/feature";
import type { BimElement, ParamValue } from "../types";
import { RUN_LINE_CODE_KEY, RUN_LINE_CODE_MAX } from "./service-line-code";

/** A straight piece may carry its own printed code. An older peer keeps the value but prints the system's code, so writers refuse first. */
export const RUN_LINE_CODE_FEATURE = "graphics:run_line_code";

/** Why this element can't take a printed code of its own, in words, or null. Called for every `set_element_values`. */
export function runLineCodeRefusal(el: BimElement, incoming: Readonly<Record<string, ParamValue | null>>): string | null {
  const value = incoming[RUN_LINE_CODE_KEY];
  if (value === undefined || value === null) return null;
  if (el.kind !== "run_segment") return "Only a straight piece of a run prints a line code. Set it on the pieces, not on the fittings between them";
  if (typeof value !== "string") return "A line code is text, such as CD";
  if (value !== value.trim()) return "Leave out the spaces before and after the line code";
  if (value.length > RUN_LINE_CODE_MAX) return `Line code "${value}" is too long (at most ${RUN_LINE_CODE_MAX} characters)`;
  if (/[\r\n\t]/.test(value)) return "A line code is one line of text";
  if (!peerReads(RUN_LINE_CODE_FEATURE)) return "A line code of a run's own can't be saved yet: the model server, or a page open on this model, is an older version and would print the system's code instead. Try again once it is updated";
  return null;
}
