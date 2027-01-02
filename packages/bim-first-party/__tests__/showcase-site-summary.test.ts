// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Showcase sheet G-011: Parcel B-1's one-page site summary. The sheet prints
 * the five blocks the reads give on the shipped Showcase: zoning not set
 * (the demo floors extend beyond this parcel), cost withheld, carbon not
 * estimated, and a partial slab comparison. It prints cleanly and its print hash is stable.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { buildSheetSceneFor, layerSetOf, sheetPrintHash, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { siteSummaryBlockLines } from "@permitzip/bim-pack-development";
import { SITE_SUMMARY_SHEET, showcaseSiteSummaryOf } from "../src/seed/showcase-site-summary";

installFirstPartyAddOns();

interface Pt { readonly x: number; readonly y: number }
/** The stored fields the seed states a body's size in. */
interface Authored {
  readonly id: string; readonly kind: string; readonly typeId?: string; readonly values?: Readonly<Record<string, unknown>>;
  readonly outline?: readonly Pt[]; readonly holes?: readonly (readonly Pt[])[]; readonly slope?: { readonly rise: number };
  readonly zones?: readonly { readonly outline: readonly Pt[]; readonly rise: number }[];
  readonly placement?: { readonly holes?: readonly (readonly Pt[])[] };
  readonly start?: Pt; readonly end?: Pt; readonly height?: number; readonly hostId?: string;
  readonly position?: Pt; readonly size?: Pt; readonly rotationDeg?: number;
}

/** Plan or face area, m², of everything given the slab concrete, by kind, worked from the sizes the seed states and none of the quantity reads. */
function authoredConcreteM2(model: ModelState): Record<string, number> {
  const CONCRETE = "architecture.concrete_slab";
  const all = model.elements as unknown as Readonly<Record<string, Authored>>;
  const polygon = (p: readonly Pt[]) => Math.abs(p.reduce((sum, a, i) => { const b = p[(i + 1) % p.length]!; return sum + a.x * b.y - b.x * a.y; }, 0)) / 2e6;
  const along = (rise: number) => Math.sqrt(1 + rise * rise);
  const inside = (p: Pt, ring: readonly Pt[]) => ring.reduce((hit, a, i) => { const b = ring[(i + 1) % ring.length]!; return (a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x ? !hit : hit; }, false);
  const box = (el: Authored) => {
    const turned = (el.rotationDeg ?? 0) % 180 === 90;
    const [w, d] = turned ? [el.size!.y, el.size!.x] : [el.size!.x, el.size!.y];
    return { x0: el.position!.x - w / 2, x1: el.position!.x + w / 2, y0: el.position!.y - d / 2, y1: el.position!.y + d / 2 };
  };
  const areaOf = (el: Authored): number => {
    if (el.kind === "wall") {
      expect(Object.values(all).filter((other) => other.hostId === el.id)).toEqual([]); // none has a door or a window
      return (Math.hypot(el.end!.x - el.start!.x, el.end!.y - el.start!.y) * el.height!) / 1e6;
    }
    if (el.kind === "component") {
      const outline = el.values?.["struct.footing_outline"];
      if (typeof outline === "string") return polygon((JSON.parse(outline) as [number, number][]).map(([x, y]) => ({ x, y })));
      const full = (el.size!.x * el.size!.y) / 1e6;
      if (el.values?.["struct.pedestal_shape"] === "round") return (full * Math.PI) / 4;
      // A strip that butts to a pad stops at it: the pad's concrete is the pad's.
      const butts = el.values?.["struct.footing_butts_to"];
      const pads = typeof butts === "string" ? (JSON.parse(butts) as { pads: string[] }).pads : [];
      const a = box(el);
      return pads.map((id) => box(all[id]!)).reduce((left, b) => left - (Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))) / 1e6, full);
    }
    // Slabs and roofs, along their slope. A roof drained in zones has a slope for each.
    const faces = el.zones ?? [{ outline: el.outline!, rise: el.slope?.rise ?? 0 }];
    const holes = el.holes ?? el.placement?.holes ?? [];
    const riseAt = (p: Pt) => faces.find((f) => inside(p, f.outline))?.rise ?? 0;
    return faces.reduce((sum, f) => sum + polygon(f.outline) * along(f.rise), 0) - holes.reduce((sum, h) => sum + polygon(h) * along(riseAt(h[0]!)), 0);
  };
  const byKind: Record<string, number> = {};
  for (const el of Object.values(all)) {
    if (!["wall", "slab", "architecture.roof", "ceiling", "component", "column", "beam"].includes(el.kind)) continue;
    const layers = layerSetOf(model.elements, model.elements[el.id as keyof typeof model.elements]!)?.layers;
    const own = el.values?.["material.id"] ?? (el.typeId === undefined ? undefined : all[el.typeId]?.values?.["material.id"]);
    const times = layers ? layers.filter((l) => l.materialId === CONCRETE).length : own === CONCRETE ? 1 : 0;
    if (times > 0) byKind[el.kind] = (byKind[el.kind] ?? 0) + times * areaOf(el);
  }
  return byKind;
}

describe("Showcase G-011: site summary", () => {
  const model = createShowcaseDemoModel();

  it("prints the five blocks the reads give on the finished Showcase", () => {
    const summary = showcaseSiteSummaryOf(model);
    expect(summary.blocks.map((b) => [b.name, b.state])).toEqual([
      ["zoning", "not_set"], ["yield", "computed"], ["cost", "withheld"], ["carbon", "not_estimated"], ["options", "not_set"],
    ]);
    const area = authoredConcreteM2(model);
    expect(area.slab).toBeCloseTo(4168.74, 1);
    expect(area["architecture.roof"]).toBeCloseTo(549.59, 1);
    expect(area.component).toBeCloseTo(242.84, 1);
    expect(area.wall).toBeCloseTo(166.7, 1);
    expect(Object.keys(area)).toHaveLength(4);
    const total = Object.values(area).reduce((sum, m2) => sum + m2, 0);
    const slab = (total * 10 / 1000).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " tCO2e";
    expect(slab).toBe("51.3 tCO2e");
    const options = summary.blocks[4]!;
    expect(options.columns).toEqual(["Baseline", "Triple glazing"]);
    expect(options.rows.find((r) => r.key === "embodied_carbon")).toMatchObject({
      state: "unverified", source: "Illustrative slab concrete only", values: [slab, slab],
    });
    const zoning = summary.blocks[0]!;
    expect(zoning.rows.filter((r) => r.state === "unverified").map((r) => r.key)).toEqual(["far", "impervious", "setbacks", "easements"]);
    expect(zoning.rows.find((r) => r.key === "impervious")).toMatchObject({ result: null, value: "Check model areas against parcel" });
    expect(zoning.notes.some((note) => note.includes("Impervious areas sum to"))).toBe(true);
    expect(zoning.rows.find((r) => r.key === "far")).toMatchObject({ limit: "max 0.65", result: null, value: "Check model areas against parcel" });
    expect(zoning.rows.find((r) => r.key === "parking")).toMatchObject({ limit: null, result: null, state: "not_set" });
    expect(summary.blocks[1]?.title).toBe("Yield (whole model)");
    expect(summary.blocks[2]!.rows.every((r) => r.value === "Withheld")).toBe(true);
    expect(model.elements[SITE_SUMMARY_SHEET]).toMatchObject({ kind: "sheet", number: "G-011" });
    const text = (buildSheetSceneFor(model, SITE_SUMMARY_SHEET, { projectName: "Showcase" }).textBlocks ?? [])
      .flatMap((b) => b.layout.lines.map((l) => l.pieces.map((p) => p.text).join(""))).join("\n");
    // The sheet was calculated before the final notes and tags. Its option basis must agree with the footer.
    const revision = /Figures read at model revision (\d+)\./.exec(text)?.[1];
    expect(revision).toBeDefined();
    summary.blocks.forEach((b, i) => {
      for (const line of siteSummaryBlockLines(b, i)) {
        expect(text).toContain(line.text.replace(`Same basis: model revision ${summary.basis.revision}.`, `Same basis: model revision ${revision}.`));
      }
    });
    expect(text).toContain("NOT ESTIMATED");
    expect(text).toContain("No verdict.");
    expect(text).not.toMatch(/\$\d/);
  });

  it("prints without collisions or overhangs, with a stable print hash", () => {
    const proof = sheetProof(model, SITE_SUMMARY_SHEET, { projectName: "Showcase" });
    expect(proof.counts.collision).toBe(0);
    expect(proof.counts.note_overhang).toBe(0);
    expect(proof.counts.title_block_overflow).toBe(0);
    const hash = sheetPrintHash(model, SITE_SUMMARY_SHEET, "Showcase");
    expect(hash).toMatch(/^sha384:/);
    expect(sheetPrintHash(createShowcaseDemoModel(), SITE_SUMMARY_SHEET, "Showcase")).toBe(hash);
  });
});
