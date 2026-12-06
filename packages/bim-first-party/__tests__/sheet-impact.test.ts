/** @jest-environment node */
import { createShowcaseDemoModel } from "../src/seed/showcase";
import {
  compareModels,
  diffSheetScenes,
  executeCommand,
  findImpactedSheets,
  withUpgradePolicy,
  type Command,
} from "@permitzip/bim-kernel";

describe("findImpactedSheets & diffSheetScenes — universal E2E coverage", () => {
  const base = createShowcaseDemoModel("impact-test");

  it("identifies the exact data-center sheets impacted by CRAH-1 / CRAH-1S edits without civil/roof false positives", () => {
    const edits: readonly Command[] = [
      { type: "set_parameters", id: "dc-crah-1", scope: "instance", values: { serves: "Data Hall 01 (2N study)" } } as Command,
      {
        type: "place_part",
        partId: "dc-crah-2n-opt",
        typeId: "showcase:dc-crah-unit@1",
        levelId: "L1",
        discipline: "mechanical",
        position: { x: Math.round(146 * 304.8), y: Math.round(69 * 304.8) },
        offsetMm: 0,
        rotationDeg: 0,
        mark: "CRAH-1S",
        values: { serves: "Data Hall 01 (2N redundant study)", chw_loop: "Secondary CHW" },
      } as Command,
    ];
    const after = withUpgradePolicy(() => true, () => {
      let cur = base;
      for (const cmd of edits) {
        const res = executeCommand(cur, cmd);
        if (!res.ok) throw new Error(res.error.message);
        cur = res.model;
      }
      return cur;
    });

    const impacted = findImpactedSheets(base, after);
    const numbers = impacted.map((s) => s.number);
    expect(numbers).toContain("M-152");
    expect(numbers).toContain("A-151");
    expect(numbers).not.toContain("C-100");
    expect(numbers).not.toContain("S-151");

    const m152 = impacted.find((s) => s.number === "M-152");
    expect(m152).toBeDefined();
    expect(m152?.highlights.length).toBeGreaterThanOrEqual(2);
    expect(m152?.highlights.map((h) => h.status)).toEqual(expect.arrayContaining(["modified", "added"]));

    // Reusable kernel diffSheetScenes primitive confirms M-152 changed and C-100 did not
    expect(diffSheetScenes(base, after, m152!.sheetId).changed).toBe(true);
    const c100 = Object.values(base.elements).find((e) => e.kind === "sheet" && e.number === "C-100");
    if (c100) expect(diffSheetScenes(base, after, c100.id).changed).toBe(false);
  });

  it("detects schedule changes (v1, v2, and form schedules) via drawScheduleView", () => {
    const rtu = base.elements["rtu-1"] as unknown as Record<string, unknown>;
    const after = {
      ...base,
      elements: {
        ...base.elements,
        "rtu-1": { ...rtu, mark: "RTU-1A" } as never,
      },
    };
    const impacted = findImpactedSheets(base, after);
    const m101 = impacted.find((s) => s.number === "M-101");
    const p103 = impacted.find((s) => s.number === "P-103");
    expect(m101?.reasons.some((r) => /Rooftop Unit Schedule/i.test(r))).toBe(true);
    expect(p103?.reasons.some((r) => /Gas Equipment Schedule/i.test(r))).toBe(true);
  });

  it("detects sheet text note edits with exact note highlight boxes", () => {
    const note = base.elements["note-g706-action-review"] as unknown as Record<string, unknown>;
    const after = {
      ...base,
      elements: {
        ...base.elements,
        "note-g706-action-review": {
          ...note,
          note: { ...(note.note as Record<string, unknown>), paragraphs: [{ runs: [{ text: "REVISED SPEC NOTE" }] }] },
        } as never,
      },
    };
    const impacted = findImpactedSheets(base, after);
    expect(impacted.map((s) => s.number)).toEqual(["G-706"]);
    expect(impacted[0]?.reasons).toEqual(["Sheet note modified"]);
    expect(impacted[0]?.highlights.length).toBeGreaterThanOrEqual(1);
  });

  it("detects detail view item edits on detail sheets", () => {
    const detailItem = Object.values(base.elements).find(
      (e) => e.kind === "drawing_item" && (e as { ownerId?: string }).ownerId === "view-detail-wh-assembly",
    ) as unknown as Record<string, unknown>;
    expect(detailItem).toBeDefined();
    const after = {
      ...base,
      elements: {
        ...base.elements,
        [detailItem.id as string]: { ...detailItem, text: "UPDATED DETAIL CALLOUT" } as never,
      },
    };
    const impacted = findImpactedSheets(base, after);
    expect(impacted.map((s) => s.number)).toContain("P-501");
    expect(impacted.find((s) => s.number === "P-501")?.highlights.length).toBeGreaterThanOrEqual(1);
  });

  it("propagates governance/spec determination edits to sheets showing the referenced element", () => {
    const det = base.elements["det-rpz-selection"] as unknown as Record<string, unknown>;
    const inner = det.determination as Record<string, unknown>;
    const after = {
      ...base,
      elements: {
        ...base.elements,
        "det-rpz-selection": {
          ...det,
          determination: { ...inner, value: "ASSE 1013 RPZ (Revised Spec)" },
        } as never,
      },
    };
    const impacted = findImpactedSheets(base, after);
    expect(impacted.map((s) => s.number)).toContain("P-101");
  });

  it("detects connection and settings changes in compareModels", () => {
    const withSettings = {
      ...base,
      settings: { ...base.settings, unitSystem: base.settings.unitSystem === "metric" ? ("imperial" as const) : ("metric" as const) },
    };
    expect(compareModels(base, withSettings).settingsChanged).toBe(true);

    const withConn = {
      ...base,
      connections: [...base.connections, { from: { elementId: "dc-crah-1", port: "a" }, to: { elementId: "rtu-1", port: "b" } } as never],
    };
    const connDiff = compareModels(base, withConn);
    expect(connDiff.connectionsChanged).toBe(true);
    expect(connDiff.connectionEndpointIds).toEqual(["dc-crah-1", "rtu-1"]);
  });
});
