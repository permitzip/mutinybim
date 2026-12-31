// SPDX-License-Identifier: Apache-2.0
import {
  OPENING_COMBINE_KEY, OPENING_VOID_ROW, isLiveElement, openingCombineName, openingHoleSpan, openingHolesOverlap, organizationOf, phasesCoexist, profileCovers,
  type ModelState, type Opening,
} from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import { onWorking, withWorkingEdits } from "./working";

/**
 * `combineWith` on `building.wallOpening` and `building.resizeOpening` (#492): one plain opening may run into others
 * already in its wall. The kernel lets openings overlap when they share a combine name. This puts one name on the
 * openings the script picked and on nothing else, then makes the edit. Every opening keeps its own record, and the wall
 * is cut once. If any part of it can't be done, none of it is.
 */
const nameOf = (o: Opening): string => `opening ${o.mark ? `${o.mark} (${o.id})` : o.id}`;
/** Never attach a new pair to an unrelated group that happens to use our suggested name. */
function unusedName(model: ModelState, wall: string, first: string): string {
  const taken = new Set<string>();
  for (const el of Object.values(model.elements)) {
    if (el.kind !== "opening" || el.hostId !== wall || !isLiveElement(el)) continue;
    const name = openingCombineName(el);
    if (name) taken.add(name);
  }
  const base = `with ${first}`;
  let name = base;
  for (let suffix = 2; taken.has(name); suffix++) name = `${base} (${suffix})`;
  return name;
}

export function combiningOpenings(
  ctx: ScriptContext,
  helper: string,
  wallOf: (model: ModelState) => string,
  combineWith: string | readonly string[],
  /** The changing opening's own name, when it has one or the script gave one. */
  own: string | undefined,
  /** Makes the edit under this name and returns the changed opening's id. */
  edit: (name: string) => string,
): string {
  const fail = (why: string): never => { throw new ScriptRunError(`${helper}: ${why}`); };
  const ids = [...new Set(typeof combineWith === "string" ? [combineWith] : combineWith)];
  const first = ids[0];
  if (!first || ids.some((id) => typeof id !== "string" || !id.trim())) return fail("combineWith is the id, or ids, of plain openings already in this wall.");
  const plain = (model: ModelState, id: string): Opening => {
    const el = model.elements[id];
    if (!el || !isLiveElement(el)) return fail(`combineWith names "${id}", which isn't in what this script read. Add it to reads, or check the id.`);
    if (el.kind !== "opening" || el.openingType !== "opening") return fail(`combineWith names "${id}", a ${el.kind === "opening" ? el.openingType.replace(/_/g, " ") : el.kind.replace(/_/g, " ")}. Only a plain opening can share its cut: the wall has to stay whole around a door or window.`);
    return el;
  };
  const { name, unnamed } = onWorking(ctx, helper, (model) => {
    const wall = wallOf(model);
    const others = ids.map((id) => plain(model, id));
    const away = others.find((o) => o.hostId !== wall);
    if (away) return fail(`${nameOf(away)} is in wall "${away.hostId}", not in "${wall}".`);
    const names = [...new Set([own, ...others.map((o) => openingCombineName(o) ?? undefined)].filter((n) => n !== undefined))];
    if (names.length > 1) return fail(`these openings already combine under different names (${names.map((n) => JSON.stringify(n)).join(", ")}). Changing one could undo an overlap it already has. Set the same "${OPENING_COMBINE_KEY}" on every opening of both groups first.`);
    return { name: names[0] ?? unusedName(model, wall, first), unnamed: others.filter((o) => openingCombineName(o) === null).map((o) => o.id) };
  });
  return withWorkingEdits(ctx, helper, () => {
    if (unnamed.length > 0) ctx.edit({ type: "set_element_values", elementIds: unnamed, values: { [OPENING_COMBINE_KEY]: name } });
    const id = edit(name);
    onWorking(ctx, helper, (model) => {
      const changed = plain(model, id), host = model.elements[changed.hostId], span = openingHoleSpan(changed, model.elements);
      const cut = host && OPENING_VOID_ROW.voidOf(changed, host, model.elements)?.profile;
      for (const other of ids.map((o) => plain(model, o))) {
        if (!phasesCoexist(organizationOf(model), changed, other)) fail(`${nameOf(changed)} and ${nameOf(other)} never stand at the same time, so there is nothing to combine. Leave ${other.id} out of combineWith.`);
        if (!openingHolesOverlap(span, openingHoleSpan(other, model.elements))) fail(`${nameOf(changed)} doesn't reach ${nameOf(other)}, so there is nothing to combine. Leave ${other.id} out of combineWith.`);
        const its = host && OPENING_VOID_ROW.voidOf(other, host, model.elements)?.profile;
        if (cut && its && profileCovers(cut, its)) fail(`at this size ${nameOf(changed)} takes in the whole of ${nameOf(other)}, which would then cut no wall of its own. Delete ${other.id} first if one opening should serve both.`);
        if (cut && its && profileCovers(its, cut)) fail(`at this size ${nameOf(changed)} lies wholly inside ${nameOf(other)}, so it would cut no wall of its own.`);
      }
    });
    return id;
  });
}
