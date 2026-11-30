/**
 * @jest-environment node
 *
 * A sheet viewport prints a whole title type. Absent means the usual title
 * (number, name, scale, and the underline). `none` prints no title. An older
 * peer that does not advertise `documents:viewport_title` still accepts a
 * title move.
 */
import {
  DEFAULT_SETTINGS,
  VIEWPORT_TITLE_FEATURE,
  buildSheetSceneFor,
  executeCommand,
  toDocumentRecord,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Revision,
  type ViewportTitle,
} from "../src";

function run(cmds: readonly Command[], allow: (feature: string) => boolean): ModelState {
  return withUpgradePolicy(allow, () => {
    let m: ModelState = { modelId: "vp-title", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    for (const cmd of cmds) {
      const r = executeCommand(m, cmd);
      if (!r.ok) throw new Error(`${cmd.type} failed: ${r.error.message}`);
      m = { ...r.model, revision: (m.revision + 1) as Revision };
    }
    return m;
  });
}

const placed: Command[] = [
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
  { type: "create_view", viewId: "v-1", name: "Level 1 Plan", viewType: "floor_plan", props: { level: "Level 1", scale: 48 } },
  { type: "create_sheet", sheetId: "sh-1", number: "A-101", name: "Floor Plan" },
  { type: "place_viewport", viewportId: "vp-1", sheetId: "sh-1", viewId: "v-1", center: { x: 300, y: 250 } },
];

function sheetTexts(model: ModelState): string[] {
  return buildSheetSceneFor(model, "sh-1", { projectName: "P" }).primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
}

function wideLines(model: ModelState): number {
  return buildSheetSceneFor(model, "sh-1", { projectName: "P" }).primitives.filter((p) => p.kind === "line" && p.pen === "wide").length;
}

function withTitle(title: ViewportTitle): ModelState {
  return run([...placed, { type: "set_viewport_title", viewportId: "vp-1", title }], () => true);
}

describe("viewport title types", () => {
  const base = run(placed, () => true);
  const usualLines = wideLines(base);

  it("prints the usual title until one is chosen", () => {
    const open = sheetTexts(base);
    expect(open.some((t) => t.includes("LEVEL 1 PLAN"))).toBe(true);
    expect(open.some((t) => t.startsWith("SCALE:"))).toBe(true);
    expect(open).toContain("1  LEVEL 1 PLAN");

    const noScale = sheetTexts(withTitle("no_scale"));
    expect(noScale.some((t) => t.includes("LEVEL 1 PLAN"))).toBe(true);
    expect(noScale.some((t) => t.startsWith("SCALE:"))).toBe(false);
    expect(wideLines(withTitle("no_scale"))).toBe(usualLines);

    const titleOnly = sheetTexts(withTitle("title_only"));
    expect(titleOnly).toContain("1  LEVEL 1 PLAN");
    expect(titleOnly.some((t) => t.startsWith("SCALE:"))).toBe(true);
    expect(wideLines(withTitle("title_only"))).toBe(usualLines - 1);

    const numberOnly = sheetTexts(withTitle("number_only"));
    expect(numberOnly.some((t) => t.includes("LEVEL 1 PLAN"))).toBe(false);
    expect(numberOnly.some((t) => t.startsWith("SCALE:"))).toBe(false);
    expect(numberOnly).toContain("1");
    expect(wideLines(withTitle("number_only"))).toBe(usualLines);

    const none = withTitle("none");
    const vp = none.elements["vp-1"];
    if (vp?.kind !== "viewport") throw new Error("expected viewport");
    expect(vp.title).toBe("none");
    expect(toDocumentRecord(vp)).toMatchObject({ title: "none" });
    const hidden = sheetTexts(none);
    expect(hidden.some((t) => t.includes("LEVEL 1 PLAN"))).toBe(false);
    expect(hidden.some((t) => t.startsWith("SCALE:"))).toBe(false);
    expect(hidden).not.toContain("1");
    expect(hidden).not.toContain("1  LEVEL 1 PLAN");
    expect(wideLines(none)).toBe(usualLines - 1);
  });

  it("refuses a title type on an older peer and still moves the title", () => {
    const refused = withUpgradePolicy(
      () => false,
      () => executeCommand(base, { type: "set_viewport_title", viewportId: "vp-1", title: "none" }),
    );
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.message).toMatch(/Viewport titles/);

    const moved = withUpgradePolicy(
      (feature) => feature !== VIEWPORT_TITLE_FEATURE,
      () => executeCommand(base, { type: "set_viewport_title", viewportId: "vp-1", titleOffsetMm: { x: 10, y: 4 } }),
    );
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const vp = moved.model.elements["vp-1"];
    if (vp?.kind !== "viewport") throw new Error("expected viewport");
    expect(vp.titleOffsetMm).toEqual({ x: 10, y: 4 });
    expect(vp.title).toBeUndefined();
  });
});
