import { linkedMoveBounds, type MoveLink } from "@permitzip/bim-lint";
import type { ScriptContext } from "./context";
import { onUneditedInput } from "./working";

/** Preserve the same input attestation and unknown-link policy across move checks. */
export function moveLinks(ctx: ScriptContext, helper: string): MoveLink[] {
  return onUneditedInput(ctx, helper, (_input, slice) =>
    linkedMoveBounds(slice?.linkedSources ?? [], slice?.moveLinkInventoryComplete));
}
