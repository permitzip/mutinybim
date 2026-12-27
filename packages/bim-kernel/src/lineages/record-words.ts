import { mergeElementName } from "../branches/merge-refs";
import { boundedWords } from "../words";
import type { ElementAt, MergeConflict } from "../branches/merge-types";
import { stateAt } from "../branches/state-at";
import { asElementId, type ElementId } from "../types";
import type { LineageSide } from "./compare";

/**
 * What a person reads about the records a copy changed: their names, and why
 * an accept back was refused, with what to pick or change next.
 */

const NAMED = 5;
const WORDS_MAX = 1000;

const isGone = (el: ReturnType<ElementAt>): boolean => el === null || ("deleted" in el && el.deleted === true);

/** Each record's name on the copy; one the copy deleted keeps the name it had, and says so. */
export function changedRecordNames(child: LineageSide, anchorRevision: number, ids: readonly string[]): Record<string, string> {
  const at: ElementAt = (id) => child.head.elements[id] ?? null;
  const all = ids.map(asElementId);
  const gone = all.filter((id) => isGone(at(id)));
  const before = gone.length > 0 ? stateAt(child.head, anchorRevision, child.changes, gone) : {};
  const out: Record<string, string> = {};
  for (const id of all) {
    const now = at(id);
    out[id] = isGone(now) ? `${mergeElementName(now ?? before[id] ?? null, id)} (deleted)` : mergeElementName(now, id);
  }
  return out;
}

export interface AcceptBackSides {
  readonly base: ElementAt;
  readonly target: ElementAt;
  readonly child: ElementAt;
  /** The records picked to go back, and every record the copy changed. */
  readonly chosen: ReadonlySet<string>;
  readonly changedOnChild: ReadonlySet<string>;
  /** The name of the copy they go back to. */
  readonly targetName: string;
}

function listed(names: readonly string[]): string {
  if (names.length > NAMED) return `${names.slice(0, NAMED).join(", ")} and ${names.length - NAMED} more`;
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Why an accept back can't land, by name, and what to do about each. */
export function acceptBackRefusal(conflicts: readonly MergeConflict[], sides: AcceptBackSides): string {
  const nameOf = (id: ElementId) => mergeElementName(sides.child(id) ?? sides.target(id) ?? sides.base(id), id);
  const names = (ids: readonly ElementId[]) => listed(ids.map(nameOf));
  const { targetName } = sides;
  const out: string[] = [];
  const changedOnBoth: ElementId[] = [];
  for (const c of conflicts) {
    const others = c.dependentIds ?? [];
    const name = nameOf(c.elementId);
    if (c.kind === "deleted_on_branch" && others.length > 0) {
      // The copy may already have let go of it: then those changes go back too.
      const pick = others.filter((id) => sides.changedOnChild.has(id) && !sides.chosen.has(id));
      const change = others.filter((id) => !pick.includes(id));
      const why = `${name} can't be deleted on ${targetName} yet: ${names(others)} still ${others.length === 1 ? "uses" : "use"} it there.`;
      if (change.length === 0) out.push(`${why} Pick ${names(pick)} as well, then accept again.`);
      else out.push(`${why} ${pick.length > 0 ? `Pick ${names(pick)} as well, and change` : "Change"} ${names(change)} on ${targetName} first, or leave ${name} out.`);
    } else if (c.kind === "deleted_on_main" && others.length > 0) {
      const them = others.length === 1 ? "it" : "them";
      out.push(`${name} uses ${names(others)}, which ${others.length === 1 ? "was" : "were"} deleted on ${targetName} after this copy was made. Put ${them} back there, change ${name} on the copy, or leave ${name} out.`);
    } else if (c.kind === undefined || c.kind === "both_modified" || c.kind === "both_added" || c.kind === "deleted_on_main" || c.kind === "deleted_on_branch") {
      changedOnBoth.push(c.elementId);
    } else out.push(c.words);
  }
  if (changedOnBoth.length > 0) {
    out.unshift(`${names(changedOnBoth)} also changed on ${targetName} after this copy was made. Compare the two, then leave ${changedOnBoth.length === 1 ? "it" : "them"} out.`);
  }
  return boundedWords(out.join(" "), WORDS_MAX);
}

/** Why a chosen record can't go back alone: it uses something new that wasn't picked. */
export function newRecordsNeeded(id: ElementId, missing: readonly ElementId[], child: ElementAt): string {
  const needed = listed(missing.map((m) => mergeElementName(child(m), m)));
  return `${mergeElementName(child(id), id)} uses ${needed}, which ${missing.length === 1 ? "is" : "are"} new on this copy. Pick ${needed} as well, then accept again.`;
}
