// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { asElementId } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { framePackage, type FramePackage } from "../src/fabrication/frame-package";
import { frameSolids } from "../src/fabrication/frame-solids";
import { identityChanges, readIdentityMap, traceIdentity, type IdentityMap } from "../src/fabrication/frame-identity-map";
import { run } from "./shear-plate-kit";
import { BUILDING_JOB, JOB, SPECIFICATIONS, steelFrame } from "./steel-frame-kit";

/** One ID for each thing, from the model through every file and from one issue to the next. */
const IN = 25.4, TIME = { timeStamp: "2026-12-30T00:00:00Z" };
const made = (model: ModelState, job: unknown = BUILDING_JOB): FramePackage => { const p = framePackage(model, job, TIME); if ("problems" in p) throw new Error(p.problems.join("\n")); return p; };
const text = (p: FramePackage, end: string): string => String(p.files.find((f) => f.name.endsWith(end))?.data);
const mapOf = (p: FramePackage): IdentityMap => { const m = readIdentityMap(text(p, "identity-map.json")); if ("problems" in m) throw new Error(m.problems.join("\n")); return m; };
const set = (id: string, values: Readonly<Record<string, string>>): ModelState => run(steelFrame(), { type: "set_element_values", elementIds: [asElementId(id)], values });
const whole = made(steelFrame()), map = mapOf(whole), of = (m: IdentityMap, id: string) => { const t = m.things.find((x) => x.id === id); if (!t) throw new Error(`no ${id}`); return t; };
const not = (now: IdentityMap) => identityChanges(map, now).filter((c) => c.change !== "unchanged");
/** What keeps its name whatever happens to its size, grade or mark. */
const guids = (m: IdentityMap) => new Map(m.things.flatMap((t) => (t.ifc ? [[t.id, t.ifc.globalId] as const] : [])));
const sameNames = (now: IdentityMap): void => { const was = guids(map); for (const [id, g] of guids(now)) if (was.has(id)) expect([id, g]).toEqual([id, was.get(id)]); };

describe("one map", () => {
  it("is the same each time the same job is made", () => {
    const again = made(steelFrame());
    expect(text(again, "identity-map.json")).toBe(text(whole, "identity-map.json"));
    expect(text(again, ".ifc")).toBe(text(whole, ".ifc"));
  });
  it("has everything of the 3D view, the manifest and the 3D model file", () => {
    const view = frameSolids(steelFrame(), BUILDING_JOB), ids = new Set(map.things.map((t) => t.id)), manifest = JSON.parse(text(whole, "_job-manifest.json")) as Record<"pieces" | "holes" | "bolts" | "anchorRods" | "welds", readonly { readonly id: string }[]>;
    if ("problems" in view) throw new Error(view.problems.join("\n"));
    expect(view.solids.length).toBeGreaterThan(150);
    expect(view.solids.map((s) => s.id).filter((id) => !ids.has(id))).toEqual([]);
    for (const k of ["pieces", "holes", "bolts", "anchorRods", "welds"] as const) expect(manifest[k].map((x) => x.id).filter((id) => !ids.has(id))).toEqual([]);
    // Every GlobalId the map gives is in the file, once.
    for (const t of map.things) expect(text(whole, ".ifc").split(`'${t.ifc?.globalId}'`)).toHaveLength(2);
  });
  it("gives a member another GlobalId than its design has, and says which is which", () => {
    for (const t of map.things) if (t.design) expect(t.design.globalId).not.toBe(t.ifc?.globalId);
    expect(map.things.filter((t) => t.design).map((t) => t.id).sort()).toEqual([...JOB.members].sort());
    expect(new Set([...map.things.flatMap((t) => [t.ifc?.globalId, t.design?.globalId]), ...map.relations.map((r) => r.globalId)].filter((g) => g)).size).toBe(map.things.length + 15 + map.relations.length);
  });
  it("keeps an element's own GlobalId where it was imported with one", () => {
    const model = steelFrame(), el = model.elements[asElementId("g0")], own = "1xS3BCk291UvhgP2dvNsgp";
    if (!el) throw new Error("no g0");
    const t = of(mapOf(made({ ...model, elements: { ...model.elements, [el.id]: { ...el, provenance: { ifcGlobalId: own } } as typeof el } })), "g0");
    expect(t.design).toEqual({ globalId: own, basis: "imported" });
    // Steel from another program is not made here, and is not left out of the map for it.
    expect(t).toMatchObject({ state: "withheld", kind: "beam", ifc: null, reasons: [expect.stringMatching(/provenance/)] });
  });
  it("follows a girder to all that is made for it, and a bolt back to its girder", () => {
    const g = traceIdentity(map, "g0"), design = of(map, "g0").design?.globalId ?? "", bolt = of(map, "g0:start/bolt-1");
    expect(g?.connections.map((c) => [c.id, c.kind, [...c.parts], c.fasteners.length, c.welds.length])).toEqual(expect.arrayContaining([["g0:start", "single plate", ["g0:start.plate"], 4, 1], ["g0:end", "single plate", ["g0:end.plate"], 4, 1]]));
    // A filler frames into it with nothing of its own on it but the filler's plate, which leaves the shop on the girder.
    expect(g?.assembly?.of).toEqual(expect.arrayContaining(["g0", "f0:start.plate", "f0:start/weld"]));
    expect(g?.drawings.length).toBeGreaterThan(0);
    expect(traceIdentity(map, design)?.thing.id).toBe("g0");
    const back = traceIdentity(map, bolt.ifc?.globalId ?? "");
    expect(back?.sources.map((t) => t.id).sort()).toEqual(["c00", "g0"]);
    expect(back?.loose).toMatch(/at the site/);
    expect(back?.thing.of).toEqual(["g0", "g0:start.plate"]);
    expect(traceIdentity(map, "g0:start.plate")?.assembly?.id).toBe("c00/assembly");
    expect(traceIdentity(map, "nothing")).toBeNull();
  });
});

describe("the next issue", () => {
  it("keeps every name when a section changes, and says what is another shape", () => {
    const now = mapOf(made(set("g1", { "struct.section": "W21X44" }))), all = not(now);
    sameNames(now);
    expect(all.find((c) => c.id === "g1")).toMatchObject({ change: "changed", what: expect.arrayContaining(["shape"]) });
    expect(all.filter((c) => c.change === "new" || c.change === "removed")).toEqual([]);
    expect(of(now, "b00").shape).toBe(of(map, "b00").shape);
    // Its own two plates are lower on the columns and the fillers' two stand on a thicker web, and each weld goes with its plate.
    const moved = (end: RegExp) => all.filter((c) => c.change === "changed" && c.what.includes("place") && end.test(c.id)).map((c) => c.id.split(/[./]/)[0]).sort();
    expect(moved(/\.plate$/)).toEqual(["f0:end", "f1:start", "g1:end", "g1:start"]); expect(moved(/\/weld$/)).toEqual(moved(/\.plate$/));
  });
  it("tells another grade from another shape", () => {
    const now = mapOf(made(set("g1", { "struct.grade": "A572-50" })));
    sameNames(now);
    const g = not(now).find((c) => c.id === "g1");
    expect(g?.what).toContain("material"); expect(g?.what).not.toContain("shape"); expect(g?.what).not.toContain("place");
  });
  it("distinguishes commas inside names from list boundaries and reports changed machine files", () => {
    const piece = of(map, "g0");
    const named = (names: string[], machineFiles: string[]): IdentityMap => ({
      ...map, things: [{ ...piece, of: names, drawings: names, machineFiles }],
    });
    const before = named(["A,B", "C"], ["old.nc1"]);
    const after = named(["A", "B,C"], ["new.nc1"]);
    expect(identityChanges(before, after)).toEqual([
      { id: piece.id, kind: piece.kind, change: "changed", what: ["what it holds", "drawings", "machine files"] },
    ]);
    expect(identityChanges(before, named(["A,B", "C"], ["new.nc1"]))[0]?.what).toEqual(["machine files"]);
  });
  it("tells a thicker plate of one design from everything else", () => {
    const now = mapOf(made(steelFrame(), { ...BUILDING_JOB, specifications: { ...BUILDING_JOB.specifications, flange: { ...BUILDING_JOB.specifications.flange, plateThickness: 0.5 * IN } } }));
    sameNames(now);
    expect(not(now).filter((c) => c.what.includes("shape")).map((c) => c.id).sort()).toEqual(["g0", "g1", "g2"].flatMap((g) => [`${g}:end.plate`, `${g}:start.plate`]));
  });
  it("adds and takes off bolts by their own names when a connection has another row count", () => {
    const now = mapOf(made(steelFrame(), { ...BUILDING_JOB, specifications: { ...BUILDING_JOB.specifications, flange: { ...BUILDING_JOB.specifications.flange, boltRows: 3, plateHeight: 9 * IN } } }));
    sameNames(now);
    const gone = not(now).filter((c) => c.change === "removed").map((c) => c.id);
    expect(gone.filter((id) => id.includes("/bolt-")).sort()).toEqual(["g0", "g1", "g2"].flatMap((g) => [`${g}:end/bolt-4`, `${g}:start/bolt-4`]));
    expect(not(now).filter((c) => c.change === "new")).toEqual([]);
  });
  it("lists a deleted filler and all that was its own as removed", () => {
    const without = (m: string): boolean => m !== "f0", now = mapOf(made(run(steelFrame(), { type: "delete_elements", ids: [asElementId("f0")], policy: "disconnect" }), { ...BUILDING_JOB, members: JOB.members.filter(without), joints: BUILDING_JOB.joints.filter((j) => without(j.beam)) }));
    sameNames(now);
    const gone = not(now).filter((c) => c.change === "removed").map((c) => c.id);
    expect(gone).toEqual(expect.arrayContaining(["f0", "f0:start.plate", "f0:start/bolt-1", "f0:end/weld"]));
    expect(gone.filter((id) => !id.startsWith("f0")).every((id) => /^g[01]\/|assembly/.test(id))).toBe(true);
  });
  it("says replaced, not changed, where a new member took an old one's ID", () => {
    const older: IdentityMap = { ...map, things: map.things.map((t) => (t.id === "g0" ? { ...t, version: 9 } : t)) };
    expect(identityChanges(older, map).find((c) => c.id === "g0")).toMatchObject({ change: "replaced" });
  });
});

it("holds withheld members as withheld, and names what each open relation lacks", () => {
  const p = made(steelFrame(), { ...BUILDING_JOB, joints: BUILDING_JOB.joints.filter((j) => j.beam !== "f0") }), m = mapOf(p), held = m.things.filter((t) => t.state === "withheld").map((t) => t.id);
  expect(held).toContain("f0"); expect(m.complete).toBe(false);
  for (const id of held) { expect(of(m, id).ifc).toBeNull(); expect(of(m, id).reasons.length).toBeGreaterThan(0); expect(of(m, id).design).not.toBeNull(); }
  expect(m.open.filter((o) => o.missing.some((x) => held.includes(x))).length).toBeGreaterThan(0);
  expect(p.report.modelFile?.scope).toMatch(/^PARTIAL/);
  sameNames(m);
  // Steel that is made in both files is one logical piece, with one name.
  const both = [...guids(m).keys()].filter((id) => guids(map).has(id));
  expect(both.length).toBeGreaterThan(50);
});

it("refuses a damaged map in words", () => {
  expect(readIdentityMap("{")).toMatchObject({ problems: [expect.stringMatching(/damaged/)] });
  expect(readIdentityMap(JSON.stringify({ ...map, things: [{ id: 3 }] }))).toMatchObject({ problems: [expect.stringMatching(/things\.0/)] });
  expect(SPECIFICATIONS.flange.boltRows).toBe(4);
});
