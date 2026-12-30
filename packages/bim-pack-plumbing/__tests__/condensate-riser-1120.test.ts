/**
 * @jest-environment node
 *
 * #1120: a condensate riser drew nothing, so its view kept the frame of an empty
 * drawing whatever `compact` and `maxWidthMm` said. And a typical load point on
 * the lowest level drew on down to a "No level" row.
 */
import { evaluateDiagram, withUpgradePolicy, type DiagramHints, type PartTypeDefinition, type ViewElement } from "@permitzip/bim-kernel";
import { plumbingDiagramGraph } from "../src";
import { Building } from "../../bim-kernel/__tests__/fixtures/electrical-building";
import { partType } from "../../bim-kernel/__tests__/fixtures/sample-market-risers";

const FT = 304.8;
const FLOOR = 12;
const FLOORS = 4;
const pvc = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * 25.4, material: "pvc" as const });

interface Sys {
  readonly id: string;
  readonly kind: "condensate" | "sanitary";
  readonly name: string;
}
const COND: Sys = { id: "sys-cd", kind: "condensate", name: "Condensate" };
const COND_EAST: Sys = { id: "sys-cd-east", kind: "condensate", name: "Condensate East" };
const SAN: Sys = { id: "sys-san", kind: "sanitary", name: "Sanitary" };

function fourStoreys(): Building {
  const b = new Building();
  for (let i = 2; i <= FLOORS; i++) b.ok({ type: "create_level", levelId: `lvl-${i}`, name: `Level ${i}`, elevationMm: (i - 1) * FLOOR * FT });
  return b;
}

type Connector = PartTypeDefinition["connectors"][number];
/** A part whose connectors carry condensate. */
function condensatePart(name: string, category: PartTypeDefinition["category"], connectors: readonly (Partial<Connector> & { readonly id: string })[]): PartTypeDefinition {
  const base = partType(name, category, connectors.map((c) => ({ id: c.id, kind: "sanitary" })));
  return { ...base, connectors: base.connectors.map((c, i) => ({ ...c, systemKind: "condensate", ...connectors[i] })) };
}
/** The catalog's units make condensate: their drain connector is a source. */
const AIR_HANDLER = condensatePart("Air handler", "mechanical_equipment", [{ id: "c", flowDirection: "out", role: "source" }]);
const PUMP = condensatePart("Condensate pump", "pipe_accessory", [{ id: "in", direction: [-1, 0, 0] }, { id: "out" }]);
const FIXTURE = partType("Lavatory", "plumbing_fixture", [{ id: "c", kind: "sanitary", flow: 1 }]);

/** `stacks` stacks on one main at `y` ft, each with a branch 8 ft over every floor: air handler, pump and 3/4 in. discharge on condensate, a fixture on sanitary. */
function drain(b: Building, sys: Sys, stacks: number, y = 0): void {
  const p = sys.id;
  const run = (idPrefix: string, inches: number, points: readonly (readonly [number, number, number?])[], ends: object = {}) =>
    b.ok({
      type: "route_run", idPrefix: `${p}-${idPrefix}`, levelId: "lvl-1", domain: "pipe", size: pvc(inches), system: sys, ...(points[0]?.[2] === undefined ? {} : { elevationMm: points[0][2] * FT }),
      points: points.map(([px, py, pz]) => ({ x: px * FT, y: (y + py) * FT, ...(pz === undefined ? {} : { elevationMm: pz * FT }) })), ...ends,
    });
  /** The piece of a run standing at `at` ft along an axis, and its height there. */
  const pieceAt = (idPrefix: string, axis: "x" | "z", at: number) => {
    for (const e of Object.values(b.head.elements)) {
      if (e.kind !== "run_segment" || !e.id.startsWith(`${p}-${idPrefix}-s`)) continue;
      const t = (at * FT - e.start[axis]) / (e.end[axis] - e.start[axis]);
      if (t > 0 && t < 1) return { id: e.id, zFt: (e.start.z + t * (e.end.z - e.start.z)) / FT };
    }
    throw new Error(`no ${idPrefix} at ${axis} ${at}`);
  };
  const place = (partId: string, typeId: string, type: PartTypeDefinition, xFt: number, zFt: number, mark: string) =>
    withUpgradePolicy(() => true, () => b.ok({ type: "place_part", partId, typeId, ...(b.head.elements[typeId] ? {} : { partType: type }), levelId: "lvl-1", position: { x: xFt * FT, y: (y + 6) * FT }, offsetMm: zFt * FT, rotationDeg: 180, mark }));

  run("main", 3, [[0, 0, -3], [stacks * 30 + 10, 0, -3]], { slopeInPerFt: 0.125 });
  for (let s = 0; s < stacks; s++) {
    const x = 10 + s * 30;
    const main = pieceAt("main", "x", x);
    run(`k${s}`, 2, [[x, 6, FLOORS * FLOOR - 2], [x, 6, main.zFt + 0.125], [x, 0, main.zFt]], { to: { kind: "run_branch", segmentId: main.id } });
    for (let f = 1; f <= FLOORS; f++) {
      const z = (f - 1) * FLOOR + 8;
      const to = { kind: "run_branch", segmentId: pieceAt(`k${s}`, "z", z).id };
      const unit = `${p}-u${s}-${f}`;
      if (sys.kind === "sanitary") {
        place(unit, "t-fixture", FIXTURE, x + 8, z, `L${s}${f}`);
        run(`b${s}-${f}`, 0.75, [[x, 6]], { from: { kind: "part", partId: unit, connectorId: "c" }, to });
        continue;
      }
      place(unit, "t-ahu", AIR_HANDLER, x + 12, z, `AH${s}${f}`);
      place(`${unit}-pump`, "t-pump", PUMP, x + 8, z, `CP${s}${f}`);
      run(`a${s}-${f}`, 0.75, [], { from: { kind: "part", partId: unit, connectorId: "c" }, to: { kind: "part", partId: `${unit}-pump`, connectorId: "in" } });
      run(`b${s}-${f}`, 0.75, [[x, 6]], { from: { kind: "part", partId: `${unit}-pump`, connectorId: "out" }, to });
    }
  }
}

function riser(b: Building, hints: DiagramHints) {
  const view = { id: "v" as ViewElement["id"], props: { diagram: { kind: "plumbing_riser" as const, hints } } };
  const ev = evaluateDiagram(b.head.elements, view, "imperial");
  if (!ev) throw new Error("no riser");
  return { ...ev, words: ev.texts.map((t) => t.text), width: ev.extent.max.x - ev.extent.min.x };
}

const CONDENSATE: DiagramHints = { systemKinds: ["condensate"] };

describe("#1120 condensate on the plumbing riser", () => {
  it("draws every pumped branch, and fits the width it is given", () => {
    const b = fourStoreys();
    drain(b, COND, 6);
    const natural = riser(b, CONDENSATE);
    for (let s = 0; s < 6; s++) for (let f = 1; f <= FLOORS; f++) expect(natural.words).toEqual(expect.arrayContaining([`AH${s}${f}`, `CP${s}${f}`]));
    expect(natural.words).toEqual(expect.arrayContaining(["CONDENSATE", "LEVEL 1", "LEVEL 4"]));
    // It runs down to where the main drains, not to a unit.
    expect(plumbingDiagramGraph(b.head.elements, CONDENSATE).roots.map((r) => r.name)).toEqual(["TO DRAIN"]);

    const compact = riser(b, { ...CONDENSATE, compact: true });
    expect(compact.width).toBeLessThan(natural.width);
    const maxWidthMm = Math.round(compact.width * 0.8);
    const fitted = riser(b, { ...CONDENSATE, compact: true, maxWidthMm });
    expect(fitted.width).toBeLessThanOrEqual(maxWidthMm + 0.5);
    expect(fitted.words).toEqual(compact.words);
  });

  it("reads as condensate, not sanitary, when two systems draw side by side", () => {
    const b = fourStoreys();
    drain(b, COND, 2);
    drain(b, COND_EAST, 2, 60);
    const { words, boxes } = riser(b, CONDENSATE);
    expect(words).toEqual(expect.arrayContaining(["CONDENSATE", "CONDENSATE EAST", "CONDENSATE (CD)"]));
    const all = words.join("\n");
    expect(all).toContain("CD-1");
    expect(all).not.toMatch(/\bSAN\b|SANITARY|SEWER|\bS-\d/);
    // No cleanout is modeled, so none is drawn.
    expect(words).not.toContain("CO");
    expect(boxes.some((box) => box.name.includes("Condensate Stack CD-1"))).toBe(true);
    expect(boxes.some((box) => box.name.includes("Soil"))).toBe(false);
  });

  it("stays off a riser that doesn't name it, and leaves the sanitary drain beside it as it was", () => {
    const b = fourStoreys();
    drain(b, SAN, 2);
    const alone = riser(b, {}).words;
    drain(b, COND, 2, 60);
    expect(riser(b, {}).words).toEqual(alone);
    const both = riser(b, { systemKinds: ["sanitary", "condensate"] }).words;
    expect(both).toEqual(expect.arrayContaining(["SANITARY DRAIN (SAN)", "CONDENSATE (CD)", "CO"]));
  });
});

describe("#1120 typical loads on the lowest level", () => {
  it("keeps a load point's pipe on its own level, with no row under the lowest one", () => {
    const b = fourStoreys();
    drain(b, SAN, 2);
    const before = riser(b, { systemKinds: ["sanitary"] });
    b.ok({ type: "create_load_point", points: [{ hostId: "sys-san-main-s1", port: "start", connectionType: "WC-FT", mark: "TYP-1" }, { hostId: "sys-san-k0-s1", port: "start", connectionType: "WC-FT", mark: "TYP-4" }] });
    const after = riser(b, { systemKinds: ["sanitary"] });
    expect(after.words.join("\n")).toMatch(/TYP-1[^]*TYP-4|TYP-4[^]*TYP-1/);
    expect(after.words).not.toContain("NO LEVEL");
    // The main under the lowest floor is the lowest thing drawn, as before.
    expect(after.extent.min.y).toBeCloseTo(before.extent.min.y, 0);
  });
});
