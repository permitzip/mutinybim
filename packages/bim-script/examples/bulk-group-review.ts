/** Preview one group change for a mixed selection, leaving its phases alone. */
import { building, defineScript, units } from "@permitzip/bim-script";

const at = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    ctx.label("Review a group change for eligible selected walls");
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const wall = (id: string, y: number) => building.wall(ctx, { id, level, from: at(0, y), to: at(4000, y), thickness: units.mm(150), height: units.mm(3000) });
    const eligible = wall("review-eligible", 0);
    const locked = wall("review-locked", 1800);
    const already = wall("review-already", 3600);
    ctx.edit({ type: "create_group", groupId: "review-target", name: "Review target" });
    ctx.edit({ type: "create_group", groupId: "review-held", name: "Review held" });
    ctx.edit({ type: "assign_elements_to_group", groupId: "review-held", ids: [locked] });
    ctx.edit({ type: "assign_elements_to_group", groupId: "review-target", ids: [already] });
    ctx.edit({ type: "set_element_phases", ids: [eligible], phaseCreated: "phase-existing" });
    ctx.edit({ type: "lock_group", groupId: "review-held", locked: true });

    const review = building.groupAssignmentReview(ctx, { group: "review-target", ids: [eligible, locked, already, level] });
    if (!review.ok || review.command?.ids.length !== 1 || review.command.ids[0] !== eligible || review.locked !== 1 || review.unchanged !== 1 || review.unavailable !== 1) {
      throw new Error("The review should allow one of four: one is locked, one is already there, and a level does not take a group.");
    }
    ctx.report("Group assignment, not applied", review);
  },
});
