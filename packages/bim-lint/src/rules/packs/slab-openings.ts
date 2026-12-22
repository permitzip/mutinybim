import { areaRingsProblem, type Vec2 } from "@permitzip/bim-kernel";
import { clip, feet } from "../format";
import type { RuleDef } from "../registry";

/**
 * Stored slabs whose openings the writers would now refuse (#81).
 *
 * `create_element`, `set_element_placement` and the IFC import check a slab's
 * holes with `areaRingsProblem` before they save them, so a hole outside the
 * outline, a duplicate, an overlap or a ring that crosses itself cannot be
 * drawn today. A record saved before that check, or one that arrived another
 * way, keeps whatever it held: readers leave old records unchanged, and
 * `measuredPlanRings` gives such a slab no measured area. Nothing said so.
 *
 * This rule runs the same function over the stored geometry and reports the
 * first problem it names (it names the hole by its number). It reads only; it
 * never clips, repairs or removes an opening, and it does not change what a
 * quantity or a clash reads from the slab. Data that is not a list of corner
 * points is reported rather than thrown on, since this reads stored records
 * of any age.
 */
export const SLAB_OPENING_INVALID = "slab-opening-invalid";

const isPoint = (v: unknown): v is Vec2 =>
  typeof v === "object" && v !== null && Number.isFinite((v as { readonly x?: unknown }).x) && Number.isFinite((v as { readonly y?: unknown }).y);

const isRing = (v: unknown): v is readonly Vec2[] => Array.isArray(v) && v.length >= 3 && v.every(isPoint);

export const slabOpeningRules: readonly RuleDef[] = [
  {
    id: SLAB_OPENING_INVALID,
    version: 1,
    pack: "placement",
    severity: "warning",
    title: "A slab opening outside the slab, duplicated, overlapping another or crossing itself",
    scope: "element",
    kinds: ["slab"],
    run(ctx, el) {
      if (el.kind !== "slab") return;
      // The placement's holes are the slab's openings (the flat `outline` has none). Absent or empty: nothing to check.
      const stored: unknown = el.placement?.kind === "area" ? el.placement.holes : undefined;
      if (stored === undefined || stored === null || (Array.isArray(stored) && stored.length === 0)) return;
      const flat: unknown = el.outline;
      const placed: unknown = el.placement?.kind === "area" ? el.placement.outline : undefined;
      // The same outline the measured area and the clash body read: the flat field, else the placement's.
      const outline: unknown = isRing(flat) ? flat : placed;
      const name = ctx.name(el.id);

      let problem: string | null = null;
      let near: Vec2 | undefined;
      if (!Array.isArray(stored)) problem = "openings aren't a list of rings, so they can't be checked";
      else if (!isRing(outline)) problem = "outline isn't a list of corner points, so its openings can't be checked";
      else {
        const bad = stored.findIndex((hole: unknown) => !isRing(hole));
        if (bad >= 0) problem = `hole ${bad + 1} isn't a list of at least three corner points`;
        else {
          problem = areaRingsProblem(outline, stored as readonly (readonly Vec2[])[]);
          // The validator numbers a hole from 1 ("hole 2 must …", "holes 1 and 2 …"); the first number is the one to look at.
          const first = problem ? /^holes? (\d+)/.exec(problem)?.[1] : undefined;
          if (first !== undefined) near = (stored as readonly (readonly Vec2[])[])[Number(first) - 1]?.[0];
        }
      }
      if (problem === null) return;

      const where = near ?? (isRing(outline) ? outline[0] : undefined) ?? { x: 0, y: 0 };
      ctx.emit({
        rule: SLAB_OPENING_INVALID,
        severity: "warning",
        elementIds: [el.id],
        at: { level: ctx.levelNameOf(el), x_ft: feet(where.x, 5), y_ft: feet(where.y, 5), z_ft: feet(ctx.elevationOfLevel(ctx.levelNameOf(el)) ?? 0, 5) },
        message: clip(`${name}'s ${problem}`),
        fix: { tool: "bim_run_script", hint: "move the opening inside the slab, merge or remove a duplicate or overlapping one, or give the slab a new outline with its openings; nothing was changed" },
      });
    },
  },
];
