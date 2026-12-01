/**
 * @jest-environment node
 *
 * The showcase's seeded review markups carry written notes, so an agent reading a
 * sheet (`markups.list`) can see what the reviewer asked for. Each note sits on an
 * open stroke, on a sheet that exists, over the thing it names.
 */
import { documentIndex, markupViewportContext, type DrawingItem, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";

const FT = 304.8;

/** Every noted markup, the sheet it is on, the element it asks to change and words its note must use. */
const NOTED: Record<string, { sheet: string; target: string; says: string[] }> = {
  "markup-bccf2c3f-3c91-4cd0-9327-47b4ff4f6141": { sheet: "M-101", target: "ra-main-s5", says: ["return main", "RG-2", "16x12", "12x10"] },
  "markup-f1a4cf80-0739-4100-a74f-cc68dbd5a7d6": { sheet: "M-101", target: "rg-2", says: ["return grille", "RG-2"] },
  "markup-ea3733c3-4bba-4282-b338-00040b0f6b82": { sheet: "M-101", target: "sheet-m101", says: ["M-101", "LEVEL 1 MECHANICAL HVAC PLAN & SCHEDULES"] },
  "markup-ce624818-9b74-459e-8b1c-6005cdfe73d5": { sheet: "E-102", target: "lt-18", says: ["F1-9", "D105"] },
  "markup-7246a93e-85c1-466c-a236-a0d48ff4371c": { sheet: "E-102", target: "lt-19", says: ["F1-10", "EX-2"] },
};

function live(model: ModelState, id: string) {
  const el = model.elements[id];
  return el && !("deleted" in el && el.deleted) ? el : undefined;
}

/** Plan distance (mm) from a point to the element: a part's position or the nearest point on a run segment. */
function planDistance(el: NonNullable<ReturnType<typeof live>>, p: { x: number; y: number }): number {
  if (el.kind === "run_segment") {
    const a = el.start;
    const b = el.end;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }
  if (el.kind === "part") return Math.hypot(el.position.x - p.x, el.position.y - p.y);
  throw new Error(`${el.id} has no plan position`);
}

describe("showcase review markup notes", () => {
  const model = createShowcaseDemoModel("showcase-markup-notes");
  const idx = documentIndex(model);
  const noted: Array<{ sheetNumber: string; discipline: string | undefined; item: DrawingItem }> = [];
  for (const sheet of idx.sheets) {
    for (const item of idx.markupsBySheet.get(sheet.id) ?? []) {
      if (item.deleted || !item.markup?.note) continue;
      noted.push({ sheetNumber: sheet.number, discipline: sheet.props?.discipline as string | undefined, item });
    }
  }

  it("seeds written notes on open markups across more than one discipline", () => {
    expect(noted.length).toBeGreaterThanOrEqual(4);
    expect(noted.map((n) => n.item.id).sort()).toEqual(Object.keys(NOTED).sort());
    for (const { item } of noted) {
      expect(item.markup?.status).toBe("open");
      expect(item.markup?.note?.trim().length).toBeGreaterThan(20);
    }
    expect(new Set(noted.map((n) => n.discipline)).size).toBeGreaterThanOrEqual(2);
  });

  it.each(Object.entries(NOTED))("%s is on its sheet and names a target that exists under it", (itemId, want) => {
    const entry = noted.find((n) => n.item.id === itemId);
    expect(entry?.sheetNumber).toBe(want.sheet);
    const item = entry!.item;
    const sheet = live(model, item.ownerId);
    expect(sheet?.kind).toBe("sheet");
    for (const words of want.says) expect(item.markup?.note).toContain(words);

    const target = live(model, want.target);
    expect(target).toBeDefined();
    if (target!.kind === "sheet") {
      expect(target!.id).toBe(item.ownerId);
      return;
    }
    // The stroke is drawn over the element it asks about, as seen through a viewport on that sheet.
    const hits = markupViewportContext(model, item.ownerId, item);
    expect(hits.length).toBeGreaterThan(0);
    const b = hits[0]!.modelBoundsMm;
    const center = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
    expect(planDistance(target!, center)).toBeLessThan(3 * FT);
  });

  it("leaves the other seeded strokes as they were, without notes", () => {
    const all = idx.sheets.flatMap((s) => (idx.markupsBySheet.get(s.id) ?? []).filter((i) => !i.deleted && i.markup));
    expect(all).toHaveLength(19);
    expect(all.filter((i) => !i.markup?.note)).toHaveLength(14);
  });
});
