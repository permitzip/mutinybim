import { lengthText, unitSystemOf, type ModelState, type RunSegment } from "@permitzip/bim-kernel";
import type { RouteHandle } from "./kit-routes";
import { ScriptRunError } from "./context";

/** One straight piece of a run, as a kit call takes it: its segment id, the handle a route call returned, or the run's id. */
export type RunPieceRef = string | RouteHandle;

const lengthOf = (s: RunSegment): number => Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y, s.end.z - s.start.z);

/**
 * The straight piece `ref` names in the working model, which holds everything
 * this script has drawn so far. A run with one straight piece can be named by
 * its handle or its id; with several, the refusal lists them, because a
 * distance along the run would be measured along one of them.
 */
export function runPiece(model: ModelState, ref: RunPieceRef, helper: string, domain?: "pipe"): RunSegment {
  const id = typeof ref === "string" ? ref : ref?.prefix;
  const what = domain ? `straight ${domain}` : "straight run";
  if (typeof id !== "string" || id === "") throw new ScriptRunError(`${helper} needs \`segment\`: a ${what} segment id, or what the route call returned.`);
  const fits = (s: RunSegment): boolean => domain === undefined || s.domain === domain;
  const named = model.elements[id];
  if (named?.kind === "run_segment" && fits(named)) return named;
  const pieces = named ? [] : Object.values(model.elements).filter((el): el is RunSegment => el.kind === "run_segment" && fits(el) && el.id.startsWith(`${id}-s`) && /^\d/.test(el.id.slice(id.length + 2)));
  const [only] = pieces;
  if (only && pieces.length === 1) return only;
  if (only) {
    const units = unitSystemOf(model);
    const list = pieces.slice(0, 6).map((s) => `${s.id} (${lengthText(lengthOf(s), units)})`).join(", ");
    throw new ScriptRunError(`${helper}: run "${id}" has ${pieces.length} straight pieces. Pass the one to use as \`segment\`: ${list}${pieces.length > 6 ? ", …" : ""}.`);
  }
  throw new ScriptRunError(
    named
      ? `${helper}: "${id}" is a ${named.kind.replace(/_/g, " ")}, not a ${what} segment.`
      : `${helper}: no ${what} segment "${id}" in the working model. Draw the run earlier in this script and pass route.segment(n), or add \`run_segment\` to \`reads.kinds\` for one already in the model. A run from another preview isn't in the model until it is applied.`,
  );
}
