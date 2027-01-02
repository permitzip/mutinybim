// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { framePackage, type FrameOptions, type FramePackage } from "../src/fabrication/frame-package";
import { RECORD_NAME, type JobRecord } from "../src/fabrication/frame-record";
import { readSheet } from "../src/fabrication/checks";
import { catalogue, CUSTOM, drawnOutline, HEIGHT_FT, LENGTH_FT, MIXED_BASE, mixedFrame, mixedJob, SHAPES, SHARP_TUBE, type MixedOptions, type MixedShape } from "./mixed-profiles-kit";
import { run, TOP } from "./shear-plate-kit";
import { JOB, steelFrame } from "./steel-frame-kit";
import { asElementId } from "@permitzip/bim-kernel";
import type { SynthShape } from "./fixtures/synthetic-steel-shapes";

/**
 * One member of every family through the one job workflow. What is expected here comes from the published sizes in the kit
 * and from arithmetic written out below, never from the fabrication code. Inches and pounds, turned into mm at the end.
 */
const IN = 25.4, FT = 304.8, LB = 0.45359237, STEEL_LB_PER_IN3 = 0.2836;
type Job = ReturnType<typeof mixedJob>;
const made = (o: MixedOptions = {}, job: unknown = mixedJob(), options: FrameOptions = {}): FramePackage => { const p = framePackage(mixedFrame(o), job, { timeStamp: "2026-12-30T00:00:00Z", ...options }); if ("problems" in p) throw new Error(p.problems.join("\n")); return p; };
const refusal = (o: MixedOptions, job: unknown, options: FrameOptions = {}): string => { const p = framePackage(mixedFrame(o), job, { timeStamp: "2026-12-30T00:00:00Z", ...options }); return "problems" in p ? p.problems.join("\n") : `made ${p.files.length} files`; };
const text = (p: FramePackage, name: RegExp): string => { const f = p.files.find((x) => name.test(x.name)); if (!f) throw new Error(`no file like ${name}`); return typeof f.data === "string" ? f.data : readSheet(f.data).map((t) => t.text).join("\n"); };
const cells = (line: string): string[] => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] ?? m[2] ?? "").replaceAll('""', '"'));
/** The pieces register by member. */
const pieces = (p: FramePackage) => new Map(text(p, /register_pieces\.csv$/).split(/\r?\n/).slice(3).filter(Boolean).map((l) => { const [id = "", , , state = "", mark = "", assembly = "", section = "", , length = "", weight = "", holes = ""] = cells(l); return [id, { state, mark, assembly, section, length: Number(length), weight: Number(weight), holes: Number(holes) }] as const; }));
const piece = (p: FramePackage, id: string) => { const row = pieces(p).get(id); if (!row) throw new Error(`no piece ${id}`); return row; };

/** The cross-section's own area by hand, in square inches: rectangles, and corners of a quarter circle. */
const corner = (r: number) => (1 - Math.PI / 4) * r * r;
const areaOf = (s: Pick<MixedShape, "kind" | "d" | "b" | "t" | "tf" | "r">): number =>
  s.kind === "C" ? 2 * s.b * s.tf + (s.d - 2 * s.tf) * s.t + 2 * corner(s.r)
    : s.kind === "L" ? (s.d + s.b - s.t) * s.t + corner(s.r)
      : s.kind === "RHS" ? s.d * s.b - 4 * corner(s.r) - ((s.d - 2 * s.t) * (s.b - 2 * s.t) - 4 * corner(s.r - s.t))
        : (Math.PI / 4) * (s.d ** 2 - (s.d - 2 * s.t) ** 2);
const customArea = 2 * CUSTOM.b * CUSTOM.tf + (CUSTOM.d - 2 * CUSTOM.tf) * CUSTOM.t + 4 * corner(CUSTOM.r), sharpArea = SHARP_TUBE.d ** 2 - (SHARP_TUBE.d - 2 * SHARP_TUBE.t) ** 2;

/** A column stands on a 3/4 in plate, so its own steel is that much shorter. */
const BEAM = LENGTH_FT * FT, COLUMN = HEIGHT_FT * FT - (MIXED_BASE.plateThickness as number);
interface Family { readonly id: string; readonly name: string; readonly shape?: MixedShape; readonly length: number; readonly plf: number }
const FAMILIES: readonly Family[] = [
  { id: "wide", name: "W12X26", length: BEAM, plf: 26 },
  { id: "channel", name: "C10X15.3", shape: SHAPES.channel, length: BEAM, plf: 15.3 }, { id: "heavy", name: "MC10X22", shape: SHAPES.heavyChannel, length: BEAM, plf: 22 },
  { id: "angle", name: "L4X4X3/8", shape: SHAPES.equalAngle, length: BEAM, plf: 9.8 }, { id: "uneven", name: "L6X4X1/2", shape: SHAPES.unequalAngle, length: BEAM, plf: 16.2 },
  { id: "custom", name: "MADE-UP 12X6", length: BEAM, plf: customArea * 12 * STEEL_LB_PER_IN3 },
  { id: "square", name: "HSS6X6X3/8", shape: SHAPES.square, length: COLUMN, plf: 27.5 }, { id: "rectangle", name: "HSS8X4X1/4", shape: SHAPES.rectangle, length: COLUMN, plf: 19 }, { id: "round", name: "HSS6.000X0.250", shape: SHAPES.round, length: COLUMN, plf: 15.4 },
  { id: "sharp", name: "SHARP TUBE 5X5", length: COLUMN, plf: sharpArea * 12 * STEEL_LB_PER_IN3 },
];
/** A machine file's header after its marks: kind, length, height, flange, flange thickness, thickness, radius. An angle lies on its shorter leg. */
const HEADER: Readonly<Record<string, readonly [string, ...number[]]>> = {
  wide: ["I", BEAM, 12.2 * IN, 6.49 * IN, 0.38 * IN, 0.23 * IN], channel: ["U", BEAM, 254, 66.04, 0.436 * IN, 0.24 * IN, 0.564 * IN], heavy: ["U", BEAM, 254, 3.32 * IN, 0.575 * IN, 0.29 * IN, 0.735 * IN],
  angle: ["L", BEAM, 101.6, 101.6, 9.525, 9.525, 9.525], uneven: ["L", BEAM, 101.6, 152.4, 12.7, 12.7, 12.7], custom: ["I", BEAM, 304.8, 152.4, 12.7, 7.9375, 9.525],
  square: ["M", COLUMN, 152.4, 152.4, 0.349 * IN, 0.349 * IN, 0.525 * IN], rectangle: ["M", COLUMN, 203.2, 101.6, 0.233 * IN, 0.233 * IN, 0.35 * IN], round: ["RO", COLUMN, 152.4, 152.4, 0.233 * IN, 0.233 * IN, 0],
};
/** The profile the 3D model file has to have: its kind, then its sizes in the order the standard gives them. */
const IFC: Readonly<Record<string, readonly [string, ...number[]]>> = {
  wide: ["IFCISHAPEPROFILEDEF", 6.49 * IN, 12.2 * IN, 0.23 * IN, 0.38 * IN], custom: ["IFCISHAPEPROFILEDEF", 152.4, 304.8, 7.9375, 12.7, 9.525],
  channel: ["IFCUSHAPEPROFILEDEF", 254, 66.04, 0.24 * IN, 0.436 * IN, 0.564 * IN], heavy: ["IFCUSHAPEPROFILEDEF", 254, 3.32 * IN, 0.29 * IN, 0.575 * IN, 0.735 * IN],
  angle: ["IFCLSHAPEPROFILEDEF", 101.6, 101.6, 9.525, 9.525], uneven: ["IFCLSHAPEPROFILEDEF", 152.4, 101.6, 12.7, 12.7],
  square: ["IFCRECTANGLEHOLLOWPROFILEDEF", 152.4, 152.4, 0.349 * IN, 0.176 * IN, 0.525 * IN], rectangle: ["IFCRECTANGLEHOLLOWPROFILEDEF", 101.6, 203.2, 0.233 * IN, 0.117 * IN, 0.35 * IN],
  round: ["IFCCIRCLEHOLLOWPROFILEDEF", 76.2, 0.233 * IN], sharp: ["IFCRECTANGLEHOLLOWPROFILEDEF", 127, 127, 6.35, 0, 0],
};
const closeTo = (got: readonly number[], want: readonly number[], within = 0.02) => { for (const [i, v] of want.entries()) expect(Math.abs((got[i] ?? Number.NaN) - v)).toBeLessThan(within); };
const headerOf = (p: FramePackage, id: string): readonly [string, ...number[]] => { const lines = text(p, new RegExp(`_${piece(p, id).mark}\\.nc1$`)).split(/\r?\n/).map((l) => l.trim()), at = lines.indexOf("ST") + 1, body = lines.slice(at).filter((l) => !l.startsWith("**")); return [body[7] ?? "", ...body.slice(8, 14).map(Number)]; };
/** The members of the 3D model file: their name, their profile and its sizes. */
const solids = (p: FramePackage) => { const all = new Map([...text(p, /\.ifc$/).matchAll(/^#(\d+)=([A-Z0-9]+)\((.*)\);$/gm)].map((m) => [m[1] ?? "", { type: m[2] ?? "", args: m[3] ?? "" }]));
  /** What an element's shape leads to, through the solids and cuts between them. */
  const profile = (from: string, seen = new Set<string>()): readonly [string, ...number[]] | null => { const e = all.get(from); if (!e || seen.has(from)) return null; seen.add(from); if (e.type.endsWith("PROFILEDEF")) return [e.type, ...(e.args.split(/,#\d+,/)[1] ?? "").split(",").map((v) => (v === "$" ? Number.NaN : Number(v)))]; for (const m of e.args.matchAll(/#(\d+)/g)) { const found = /PLACEMENT|HISTORY|CONTEXT/.test(all.get(m[1] ?? "")?.type ?? "") ? null : profile(m[1] ?? "", seen); if (found) return found; } return null; };
  return new Map([...all].filter(([, e]) => /^IFC(BEAM|COLUMN)$/.test(e.type)).map(([ref, e]) => [(e.args.split(",")[2] ?? "").replaceAll("'", "").toLowerCase(), profile(ref)] as const)); };

const WHOLE = made();

describe("one member of every family, through one job", () => {
  it.each(FAMILIES)("$name: sizes, length, weight and kind in every file", ({ id, name, shape, length, plf }) => {
    const row = piece(WHOLE, id), catalogued = plf * (length / FT) * LB;
    expect(row).toMatchObject({ state: "included", section: name, holes: 0 });
    expect(Math.abs(row.length - length)).toBeLessThan(0.01);
    // A published weight is rounded to three figures, so half a percent.
    expect(Math.abs(row.weight / catalogued - 1)).toBeLessThan(0.005);
    // The steel its own sizes make has to weigh what the catalogue says, or the sizes are another shape's. A tube is weighed with its nominal wall. A channel's sloped flanges and an angle's rounded toes are not in the sizes.
    if (shape) expect(Math.abs((areaOf(shape.tnom ? { ...shape, t: shape.tnom } : shape) * 12 * STEEL_LB_PER_IN3) / shape.plf - 1)).toBeLessThan(0.035);
    const solid = solids(WHOLE).get(id);
    expect(solid?.[0]).toBe(IFC[id]?.[0]);
    closeTo((solid?.slice(1) ?? []) as number[], (IFC[id]?.slice(1) ?? []) as number[]);
    expect(text(WHOLE, new RegExp(`(assembly|beam|column)_${row.mark}\\.pdf$`)).toUpperCase()).toContain(name);
    expect(text(WHOLE, /lists_/)).toContain(`${row.mark},${length === BEAM ? "beam" : "column"},`);
    if (id === "sharp") return;
    const got = headerOf(WHOLE, id), want = HEADER[id] ?? [""];
    expect(got[0]).toBe(want[0]);
    closeTo(got.slice(1) as number[], want.slice(1) as number[]);
  });

  it("makes no machine file for a tube whose corners are not known, and says so while every other file is there", () => {
    const { mark } = piece(WHOLE, "sharp"), names = WHOLE.files.map((f) => f.name);
    expect(names.some((n) => n.endsWith(`_${mark}.nc1`))).toBe(false);
    expect(names.some((n) => n.endsWith(`_${mark}.pdf`))).toBe(true);
    expect(WHOLE.report.exceptions).toContainEqual(expect.objectContaining({ kind: "unsupported", about: mark, says: expect.stringMatching(/no machine file.*radii of its corners/) }));
    expect(names.filter((n) => /_(beam|column)_[bc]\d+\.nc1$/.test(n))).toHaveLength(9);
  });

  it("says which catalogue each section came from and what in it is simplified", () => {
    const said = WHOLE.report.exceptions.map((e) => e.says).join("\n");
    for (const { shape } of FAMILIES) if (shape) expect(said).toContain(shape.name);
    expect(said).toContain("Test shapes one");
  });

  // A 3 ft piece 12 in deep once kept to half the scale of a 10 in one, with room left for more.
  it.each([LENGTH_FT, 3])("draws beams %d ft long as large as their sheets allow", (length) => {
    const rows = made({ length }).report.drawings, scales = new Map(rows.map((r) => [r.file.replace(/^.*_(beam_b\d+)\.pdf$/, "$1"), r.layout.scale]));
    expect(rows.filter((r) => r.layout.verdict === "undersized").map((r) => r.number)).toEqual([]);
    for (let n = 1; n <= 6; n++) expect(scales.get(`beam_b${n}`)).toMatch(length === 3 ? /^6" = 1'-0"$/ : /^1 1\/2" = 1'-0"$/);
  });

  it("adds up the bill to the weight of every member and plate", () => {
    const total = Number(/^Total,.*,([\d.]+)$/m.exec(text(WHOLE, /lists_/))?.[1]), members = FAMILIES.reduce((s, f) => s + f.plf * (f.length / FT), 0), base = MIXED_BASE as unknown as Record<string, number>;
    const plates = 4 * (16 * 16 * 0.75) * STEEL_LB_PER_IN3, washers = 16 * (2 * 2 * 0.25) * STEEL_LB_PER_IN3;
    expect(base.plateLength).toBe(16 * IN);
    expect(Math.abs(total / (members + plates + washers) - 1)).toBeLessThan(0.002);
  });
});

describe("the same members elsewhere", () => {
  it.each([["turned 30 degrees", { turnDeg: 30 }], ["drawn the other way", { reversed: true }], ["turned 210 degrees and drawn the other way", { turnDeg: 210, reversed: true }]] as const)("makes the same pieces %s", (_, o) => {
    const p = made(o), solidsHere = solids(p);
    for (const { id, name, length } of FAMILIES) {
      const row = piece(p, id), was = piece(WHOLE, id);
      expect(row).toMatchObject({ section: name, length: was.length, weight: was.weight, mark: was.mark });
      expect(Math.abs(row.length - length)).toBeLessThan(0.01);
      expect(solidsHere.get(id)).toEqual(solids(WHOLE).get(id));
      if (id !== "sharp") expect(headerOf(p, id)).toEqual(headerOf(WHOLE, id));
    }
  });

  it.each([["drawn", true], ["drawn and mirrored", "mirrored"]] as const)("makes the same pieces of channels, angles and a round tube %s by their outline and a label", (_, drawn) => {
    const p = made({ drawn }, mixedJob({ drawn }));
    for (const id of ["channel", "heavy", "angle", "uneven", "round"]) {
      expect(piece(p, id)).toEqual(piece(WHOLE, id));
      closeTo(headerOf(p, id).slice(1) as number[], headerOf(WHOLE, id).slice(1) as number[], 0.03);
    }
  });

  it("gives an outline and its mirror image the same machine file only where the shape is the same both ways", () => {
    // The made-up wide flange is the same in a mirror. Turned upside down it is too.
    const p = made({ outline: (pts) => pts.map((q) => ({ x: -q.x, y: q.y })).reverse() });
    expect(headerOf(p, "custom")).toEqual(headerOf(WHOLE, "custom"));
  });
});

describe("a section that changes", () => {
  const issue = (revision: string, date: string) => ({ revision, date, note: `Issue ${revision}` }), recordOf = (p: FramePackage): JobRecord => JSON.parse(text(p, new RegExp(RECORD_NAME)));
  const first = made({}, { ...mixedJob(), issue: issue("A", "2026-12-30") }), previous = recordOf(first), next = { ...mixedJob(), previous, issue: issue("B", "2027-01-05") };

  it("changes the angle's drawing, machine file, weight and section, and nothing of the others", () => {
    const p = made({ sections: { angle: "L6X4X1/2" } }, next), changes = p.report.changes, angle = piece(p, "angle");
    expect(angle.section).toBe("L6X4X1/2");
    expect(Math.abs(angle.weight / (16.2 * 12 * LB) - 1)).toBeLessThan(0.005);
    closeTo(headerOf(p, "angle").slice(1) as number[], (HEADER.uneven?.slice(1) ?? []) as number[]);
    expect(changes?.members.filter((m) => m.change !== "unchanged" && m.what.some((w) => w.startsWith("section"))).map((m) => m.id)).toEqual(["angle"]);
    expect(changes?.members.find((m) => m.id === "channel")?.change).toBe("unchanged");
    expect(changes?.files.find((f) => f.name.endsWith(`_${piece(p, "channel").mark}.nc1`))?.change).toBe("unchanged");
  });

  it("notices the same name with other sizes in a new catalogue", () => {
    const thicker = (r: SynthShape): SynthShape => (r.manual === "C10X15.3" ? { ...r, values: { ...r.values, tw: 0.26, W: 15.9, A: 4.66 } } : r), job: Job = { ...mixedJob(), shapes: { ...mixedJob().shapes, catalogue: catalogue(thicker) } };
    const p = made({}, { ...job, previous, issue: issue("B", "2027-01-05") }), changes = p.report.changes;
    expect(changes?.members.find((m) => m.id === "channel")).toMatchObject({ change: "changed" });
    expect(headerOf(p, "channel")[5]).toBeCloseTo(0.26 * IN, 1);
    expect(changes?.members.find((m) => m.id === "heavy")?.change).toBe("unchanged");
  });
});

describe("what it does not make", () => {
  const without = (more: object): unknown => ({ ...mixedJob(), ...more }), shapes = mixedJob().shapes, row = (name: string, values: Record<string, number>) => catalogue((r) => (r.manual === name ? { ...r, values: { ...r.values, ...values } } : r));
  const reasons = (p: FramePackage, id: string) => p.report.members.find((m) => m.id === id);

  it.each([
    ["a catalogue row whose sizes do not make its weight", "channel", { shapes: { ...shapes, catalogue: row("C10X15.3", { tw: 0.6 }) } }, /weighs .* kg\/m in the job's catalogue, and its sizes there make/],
    ["a name with no catalogue", "angle", { shapes: { ...shapes, catalogue: undefined } }, /is only a name here/],
    ["a tube with no word on its wall", "square", { shapes: { ...shapes, tubeWall: undefined } }, /tubeWall does not say whether its wall is the design or the nominal/],
  ] as const)("leaves out %s and makes the rest", (_, id, more, why) => {
    const p = made({}, without(more));
    expect(reasons(p, id)).toMatchObject({ state: "withheld" });
    expect(JSON.stringify(reasons(p, id))).toMatch(why);
    expect(p.files.some((f) => f.name.endsWith(".ifc") && String(f.data).includes(`'${id.toUpperCase()}'`))).toBe(false);
    expect(reasons(p, "wide")).toMatchObject({ state: "included" });
    expect(p.report.complete).toBe(false);
  });

  it("leaves out an outline that is no steel shape it knows", () => {
    const cross = [[-1, -3], [1, -3], [1, -1], [3, -1], [3, 1], [1, 1], [1, 3], [-1, 3], [-1, 1], [-3, 1], [-3, -1], [-1, -1]], p = made({ outline: () => cross.map(([x = 0, y = 0]) => ({ x: x * 25.4, y: y * 50.8 })) });
    expect(JSON.stringify(reasons(p, "custom"))).toMatch(/is not a wide flange, channel, angle, or rectangular or round tube/);
  });

  it("takes the nominal wall when the job says so", () => {
    const p = made({}, without({ shapes: { ...shapes, tubeWall: "nominal" } }));
    expect(headerOf(p, "square")[4]).toBeCloseTo(0.375 * IN, 2);
  });

  it.each([["the machine file's flange", "nc1", (s: string) => s.replace("66.04", "76.04"), /flange width|outline/], ["its thickness", "nc1", (s: string) => s.replace(/^(\s+)6\.10$/m, "$17.10"), /thickness/]] as const)("makes nothing when %s is wrong", (_, _kind, change, why) => {
    const mark = piece(WHOLE, "channel").mark;
    expect(refusal({}, mixedJob(), { tamper: (c) => ({ ...c, pieces: c.pieces.map((q) => ("nc1" in q && q.mark === mark && q.nc1 ? { ...q, nc1: change(q.nc1) } : q)) }) })).toMatch(why);
  });

  it.each([["an angle's leg", (s: string) => s.replace(/(IFCLSHAPEPROFILEDEF\(\.AREA\.,'L6X4X1\/2',#\d+,)152\.4/, "$1150.4")], ["a round tube's wall", (s: string) => s.replace(/(IFCCIRCLEHOLLOWPROFILEDEF.*,76\.2,)5\.9182/, "$16.35")], ["a tube with its sides swapped", (s: string) => s.replace(",101.6,203.2,", ",203.2,101.6,")]] as const)("makes nothing when the 3D model file has %s wrong", (_, change) => {
    expect(refusal({}, mixedJob(), { tamper: (c) => { expect(change(c.ifc)).not.toBe(c.ifc); return { ...c, ifc: change(c.ifc) }; } })).toMatch(/gives it the section/);
  });

  it.each([SHAPES.channel, SHAPES.heavyChannel, SHAPES.equalAngle, SHAPES.unequalAngle])("puts no single plate on a beam of $name, says what a plate here joins, and changes nothing else", (shape) => {
    const whole = steelFrame(), f0 = asElementId("f0"), was = whole.elements[f0];
    if (was?.kind !== "beam") throw new Error("no beam f0");
    const { "struct.section": _name, ...values } = was.values ?? {}, model = [
      { type: "delete_elements", ids: [f0] },
      { type: "create_element", elementId: f0, levelId: asElementId("L1"), kind: "beam", classId: "struct.beam_steel", placement: was.placement, baseOffsetMm: TOP, label: shape.name, size: { widthMm: shape.b * IN, depthMm: shape.d * IN }, ...drawnOutline(shape), values },
    ].reduce((m, c) => run(m, c as never), whole), p = framePackage(model, { ...JOB, shapes: { ...shapes, members: {} } }, { timeStamp: "2026-12-30T00:00:00Z" });
    if ("problems" in p) throw new Error(p.problems.join("\n"));
    const joints = p.report.joints.filter((q) => q.beam === "f0");
    expect(joints).toHaveLength(2);
    for (const j of joints) expect(j).toMatchObject({ geometry: "unsupported", reasons: [expect.stringMatching(/joins only an upright wide flange to a wide flange/)] });
    expect(reasons(p, "f0")).toMatchObject({ state: "withheld" });
    expect(p.report.complete).toBe(false);
  });
});
