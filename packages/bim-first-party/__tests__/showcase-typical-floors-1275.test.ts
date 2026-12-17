/**
 * @jest-environment node
 *
 * #1275 on Showcase sheet M-204: unit 1B (a supply trunk off a shared main, a
 * tapped branch, two diffusers and a bulkhead soffit) on Level 1, copied to
 * Level 2 as unit 2B by one `copy_to_levels`. M-204 shows both plans.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { validateModel, type BimElement, type Ceiling, type PartInstance, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { TYPICAL_FLOOR_MAIN, TYPICAL_FLOOR_SHEET, TYPICAL_FLOOR_VIEWPORTS, TYPICAL_FLOOR_VIEWS } from "../src/seed/showcase-typical-floors";

const FT = 304.8;

describe("Showcase M-204: copy a unit to a typical floor (#1275)", () => {
  const m = createShowcaseDemoModel();
  const get = <T extends BimElement>(id: string): T => {
    const el = m.elements[id];
    if (!el) throw new Error(`missing ${id}`);
    return el as T;
  };
  const unit = (token: string) => Object.keys(m.elements).filter((id) => new RegExp(`^m204-(sa|sd|soffit)-${token}-`).test(id)).sort();

  it("unit 2B on Level 2 is unit 1B, element for element, with the level token swapped", () => {
    const l1 = unit("1b");
    expect(l1).toHaveLength(13);
    expect(unit("2b")).toEqual(l1.map((id) => id.replace("-1b-", "-2b-")).sort());
    for (const id of unit("2b")) expect((m.elements[id] as { levelId?: string }).levelId).toBe("L2");
  });

  it("keeps heights above each floor and renumbers the marks", () => {
    expect(get<PartInstance>("m204-sd-2b-1")).toMatchObject({ levelId: "L2", offsetMm: get<PartInstance>("m204-sd-1b-1").offsetMm, mark: "2B-SD-1" });
    expect(get<RunSegment>("m204-sa-2b-trunk-s1").start.z).toBe(Math.round(10 * FT));
    expect(get<Ceiling>("m204-soffit-2b-1")).toMatchObject({ levelId: "L2", heightMm: Math.round(9 * FT), form: "soffit" });
  });

  it("rewires links and the tap to the copies, and leaves the main's end open on Level 2", () => {
    expect(get<RunFitting>("m204-sa-2b-br-f3").host?.segmentId).toBe("m204-sa-2b-trunk-s1");
    expect(get<RunSegment>("m204-sa-2b-trunk-s1").branches).toEqual(["m204-sa-2b-br-f3"]);
    expect(get<PartInstance>("m204-sd-2b-2").links?.neck?.elementId).toMatch(/^m204-sa-2b-br-/);
    expect(get<RunSegment>("m204-sa-2b-trunk-s1").links.start).toBeUndefined();
    expect(get<RunSegment>(`${TYPICAL_FLOOR_MAIN}-s1`).links.end).toEqual({ elementId: "m204-sa-1b-trunk-s1", port: "start" });
  });

  it("adds no error to the model", () => {
    const ids = new Set([...unit("1b"), ...unit("2b")]);
    expect(validateModel(m).filter((i) => i.elementIds.some((id) => ids.has(id)))).toEqual([]);
  });

  it("M-204 shows the Level 1 plan and the Level 2 plan side by side", () => {
    expect(m.elements[TYPICAL_FLOOR_SHEET]).toMatchObject({ kind: "sheet", number: "M-204" });
    expect(m.elements[TYPICAL_FLOOR_VIEWPORTS.L1]).toMatchObject({ kind: "viewport", sheetId: TYPICAL_FLOOR_SHEET, viewId: TYPICAL_FLOOR_VIEWS.L1 });
    expect(m.elements[TYPICAL_FLOOR_VIEWPORTS.L2]).toMatchObject({ kind: "viewport", sheetId: TYPICAL_FLOOR_SHEET, viewId: TYPICAL_FLOOR_VIEWS.L2 });
    expect((m.elements[TYPICAL_FLOOR_VIEWS.L2] as { props?: { level?: string } }).props?.level).toBe("Level 2");
  });
});
