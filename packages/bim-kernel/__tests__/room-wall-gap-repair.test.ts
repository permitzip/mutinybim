/** @jest-environment node */
import { asElementId, executeCommand, previewRoomFromWalls, previewWallGapRepair, withUpgradePolicy, type Command } from "../src";
import { withPackSet } from "../src/packs";
import { BUILTINS, L1, L2, box, modelWith, wall } from "./a13b-fixtures";

const run = <T>(fn: () => T): T => withPackSet(BUILTINS, () => withUpgradePolicy(() => true, fn));
const inside = { x: 3500, y: 2100 };
const opened = () => box("w", 0, 0, 6000, 4000).map((w) => w.id === "w-e" ? wall("w-e", { x: 6000, y: 0 }, { x: 6000, y: 3750 }) : w);

describe("wall-gap extension preview", () => {
  it("proves a single straight extension against the existing command and does not apply or place a room", () => run(() => {
    const model = modelWith(opened());
    const before = model.elements;
    expect(previewRoomFromWalls(before, L1, inside).ok).toBe(false);
    const found = previewWallGapRepair(model, L1, inside);
    if (!found.ok) throw new Error(found.message);
    expect(found.from).toMatchObject({ wallId: "w-e", end: "end", at: { x: 6000, y: 3750 } });
    expect(found.target).toMatchObject({ wallId: "w-n", end: "start", at: { x: 6000, y: 4000 } });
    expect(found.gap).toEqual({ kind: "length", value: 0.25 });
    expect(found.changedIds).toEqual(["w-e"]);
    expect(found.outline).toHaveLength(4);
    expect(model.elements).toBe(before);
    expect(model.elements["w-e"]).toMatchObject({ end: { x: 6000, y: 3750 } });
    const applied = executeCommand(model, found.command);
    if (!applied.ok) throw new Error(applied.error.message);
    expect(previewRoomFromWalls(applied.model.elements, L1, inside)).toMatchObject({ ok: true, outline: found.outline });
    expect(Object.values(applied.model.elements).some((el) => el.kind === "space")).toBe(false);
  }));

  it("refuses a collinear gap where either wall could be extended", () => run(() => {
    const walls = box("w", 0, 0, 6000, 4000).filter((w) => w.id !== "w-n");
    const model = modelWith([...walls, wall("nw", { x: 0, y: 4000 }, { x: 2875, y: 4000 }), wall("ne", { x: 3125, y: 4000 }, { x: 6000, y: 4000 })]);
    expect(previewWallGapRepair(model, L1, inside)).toEqual({ ok: false, message: expect.stringMatching(/More than one/) });
  }));

  it("refuses if fixing the local gap would still leave the picked region open", () => run(() => {
    const model = modelWith(opened().filter((w) => w.id !== "w-w"));
    expect(previewWallGapRepair(model, L1, inside).ok).toBe(false);
  }));

  it("does not offer an extension for a closed room or a different level", () => run(() => {
    expect(previewWallGapRepair(modelWith(box("w", 0, 0, 6000, 4000)), L1, inside)).toMatchObject({ ok: false, message: expect.stringMatching(/already close/) });
    expect(previewWallGapRepair(modelWith(opened()), L2, inside)).toMatchObject({ ok: false });
  }));

  it("lists hosted openings and a bounded space affected by the repair", () => run(() => {
    let m = modelWith(box("w", 0, 0, 6000, 4000));
    const apply = (command: Command) => {
      const step = executeCommand(m, command);
      if (!step.ok) throw new Error(step.error.message);
      m = step.model;
    };
    apply({ type: "place_space_in_walls", spaceId: "office", levelId: L1, seed: inside });
    apply({ type: "create_hosted", elementId: "door", kind: "opening", openingType: "door", hostId: "w-e", s: 1500, side: 1, size: { widthMm: 900, heightMm: 2100 } });
    apply({ type: "move_line_end", elementId: "w-e", end: "end", to: { x: 6000, y: 3750 }, disjoin: true });
    expect(m.elements.office).toMatchObject({ bounds: { open: expect.anything() } });
    const found = previewWallGapRepair(m, L1, inside);
    if (!found.ok) throw new Error(found.message);
    expect(found.changedIds).toContain(asElementId("office"));
    expect(found.reviewIds).toContain(asElementId("door"));
  }));
});
