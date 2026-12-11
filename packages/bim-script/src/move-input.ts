import type { MoveLink } from "@permitzip/bim-lint";
import type { ScriptContext } from "./context";
import { onUneditedInput } from "./working";

/** Preserve the same input attestation and unknown-link policy across move checks. */
export function moveLinks(ctx: ScriptContext, helper: string): MoveLink[] {
  return onUneditedInput(ctx, helper, (_input, slice) => {
    const rows: MoveLink[] = [];
    for (const source of slice?.linkedSources ?? []) for (const item of source.elements) {
      const b = item.box;
      rows.push({ id: source.modelId + "/" + item.globalId, revision: source.revision,
        bound: { min: { x: b[0], y: b[1], z: b[2] }, max: { x: b[3], y: b[4], z: b[5] } } });
    }
    if (!slice?.moveLinkInventoryComplete) rows.push({ id: "$linked-inventory" });
    return rows;
  });
}
