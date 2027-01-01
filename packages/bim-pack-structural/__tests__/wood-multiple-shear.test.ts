/**
 * @jest-environment node
 *
 * Bolts through four or more members. The single shear values are those AWC tabulates for a 3/4 in. bolt at G 0.50
 * (Table 12A): 720 lb for 1-1/2 in. on 1-1/2 in. and 1,200 lb for 3-1/2 in. on 1-1/2 in. The rest is statics by hand.
 */
import { describe, expect, it } from "@jest/globals";
import { groupActionFactor, runWoodConnection, runWoodMultipleShear, WOOD_MULTIPLE_SHEAR_EXAMPLE, type WoodConnectionInput, type WoodMultipleShearInput } from "../src";

const EX = WOOD_MULTIPLE_SHEAR_EXAMPLE;
const wood = (name: string, thickness_in: number, load_lb: number) => ({ name, material: "sawn_or_glulam" as const, thickness_in, specific_gravity: 0.5, property_source: "SAMPLE", load_to_grain_deg: 0, load_lb });
/** One bolt, no adjustment. */
const one = (members: WoodMultipleShearInput["members"], more: Partial<WoodMultipleShearInput> = {}) => runWoodMultipleShear({
  ...EX, members, rows: 1, per_row: 1, load_duration_factor: 1, bolt: { ...EX.bolt, length_in: 24 },
  layout: { end_distance_in: 5.25, end_loading: "tension", loaded_edge_in: 3, unloaded_edge_in: 3, softwood: true }, ...more,
});
const value = (r: ReturnType<typeof runWoodMultipleShear>, key: string) => r.values.find((v) => v.key === key)?.value;
const errors = (r: ReturnType<typeof runWoodMultipleShear>) => r.issues.filter((x) => x.severity === "error").map((x) => x.message).join(" ");

describe("bolts through four or more members", () => {
  it("gives each plane the lowest single shear value", () => {
    const r = one([wood("A", 1.5, 500), wood("B", 1.5, -1000), wood("C", 1.5, 1000), wood("D", 1.5, -500)]);
    expect(value(r, "shear_planes")).toBe(3);
    expect(Math.round(Number(value(r, "z_reference")) / 10) * 10).toBe(720);
    expect(value(r, "utilisation_plane")).toBeCloseTo(500 / 720, 2);
    // One thin pair lowers every plane.
    const thick = one([wood("A", 3.5, 500), wood("B", 3.5, -1000), wood("C", 1.5, 1000), wood("D", 1.5, -500)]);
    expect(Math.round(Number(value(thick, "z_reference")) / 10) * 10).toBe(720);
  });

  it("takes each plane's force from the members' loads, not an equal share", () => {
    // 900, then 900 - 600 = 300, then 300 - 600 = -300: the first plane takes 900 lb. An equal share of 1,200 lb over three planes would be 400 lb.
    const r = one([wood("A", 1.5, 900), wood("B", 1.5, -600), wood("C", 1.5, -600), wood("D", 1.5, 300)]);
    expect(r.detail?.planes.map((p) => Math.round(p.forceLb))).toEqual([900, 300, 300]);
    expect(value(r, "status")).toBe("fails");
    expect(errors(r)).toMatch(/900 lb on each bolt between A and B/);
  });

  it("holds an inner member to crushing under both its planes", () => {
    // Each plane is 3-1/2 on 1-1/2 in.: 1,200 lb, so 850 lb passes. B takes 1,700 lb over 0.75 x 1.5 x 5,600 psi / 4 = 1,575 lb.
    const r = one([wood("A", 3.5, 850), wood("B", 1.5, -1700), wood("C", 3.5, 1700), wood("D", 1.5, -850)]);
    expect(Math.round(Number(value(r, "z_reference")) / 10) * 10).toBe(1200);
    expect(Number(value(r, "utilisation_plane"))).toBeLessThan(1);
    expect(value(r, "utilisation_inner_bearing")).toBeCloseTo(1700 / 1575, 2);
    expect(value(r, "status")).toBe("fails");
  });

  it("takes steel plates between wood members, and not two together", () => {
    const steel = (name: string, load_lb: number) => ({ name, material: "steel" as const, thickness_in: 0.25, dowel_bearing_psi: 87_000, property_source: "SAMPLE", load_to_grain_deg: 0, load_lb });
    const r = one([wood("A", 1.5, 400), steel("P1", -800), wood("B", 3.5, 800), steel("P2", -800), wood("C", 1.5, 400)]);
    expect(value(r, "status")).toBe("passes");
    expect(r.detail?.planes).toHaveLength(4);
    expect(errors(one([wood("A", 1.5, 400), steel("P1", -400), steel("P2", 400), wood("C", 1.5, -400)]))).toMatch(/Two steel plates side by side/);
  });

  it("lowers a row of bolts for how they share, and for short distances", () => {
    const r = runWoodMultipleShear(EX);
    expect(value(r, "status")).toBe("passes");
    expect(r.detail!.cg).toBeLessThan(1);
    expect(r.detail!.cg).toBeGreaterThan(0.95);
    expect(r.detail!.cDelta).toBe(1);
    expect(runWoodMultipleShear({ ...EX, layout: { ...EX.layout, end_distance_in: 2.625 } }).detail!.cDelta).toBe(0.5);
    expect(errors(runWoodMultipleShear({ ...EX, layout: { ...EX.layout, end_distance_in: 2 } }))).toMatch(/end distance is 2.00 in., under the least allowed/);
  });

  it("keeps a zero-load ply on its planes without assigning it a direction", () => {
    const run = (loads: number[]) => runWoodMultipleShear({
      ...EX, members: loads.map((load_lb, i) => ({ ...EX.members[i]!, load_lb })),
    });
    const loads = [1000, 0, -500, -500];
    const forward = run(loads);
    const reverse = run(loads.map(load => -load));
    expect(forward.detail?.planes.map(p => p.forceLb)).toEqual([1000, 1000, 500]);
    expect(reverse.detail?.cg).toBeCloseTo(forward.detail!.cg, 12);
    expect(reverse.detail?.zAdjusted).toBeCloseTo(forward.detail!.zAdjusted, 10);
    const unbalanced = run([0.1, 0.1, 0.1, 0.1]);
    expect(value(unbalanced, "status")).toBe("incomplete");
    expect(errors(unbalanced)).toContain("leave 0.4 lb with nothing to hold it");
    expect(unbalanced.detail).toBeNull();
    expect(value(run([0.1, -0.1, 0.1, -0.1]), "status")).toBe("passes");
  });

  it("refuses loads that don't balance, a short bolt, three members and another edition", () => {
    const four = [wood("A", 1.5, 500), wood("B", 1.5, -1000), wood("C", 1.5, 1000), wood("D", 1.5, -400)];
    expect(errors(one(four))).toMatch(/leave 100 lb with nothing to hold it/);
    expect(errors(one(four.slice(0, 3)))).toMatch(/use struct.wood_connection/);
    expect(errors(runWoodMultipleShear({ ...EX, bolt: { ...EX.bolt, length_in: 6 } }))).toMatch(/6 in. long and the members are 7.5 in. thick/);
    const later = runWoodMultipleShear({ ...EX, nds: { ...EX.nds, edition: "2024" } });
    expect(value(later, "status")).toBe("refused");
    expect(errors(later)).toMatch(/nds:/);
  });
});

describe("two side members that aren't alike, in double shear", () => {
  const side = (thickness_in: number, specific_gravity = 0.5) => ({ material: "sawn_or_glulam" as const, thickness_in, specific_gravity, property_source: "SAMPLE", load_to_grain_deg: 0, e_psi: 1_600_000, gross_area_in2: thickness_in * 7.25 });
  const joint: WoodConnectionInput = {
    nds: EX.nds, fastener: { type: "bolt", ...EX.bolt }, main: side(3.5), side: side(1.5), shear: "double", installation: "face", rows: 1, per_row: 1,
    layout: { end_distance_in: 5.25, end_loading: "tension", spacing_in_row_in: 3, loaded_edge_in: 3, unloaded_edge_in: 3, softwood: true },
    lateral_lb: 1000, withdrawal_lb: 0, load_source: "SAMPLE", load_duration_factor: 1, service: "dry",
  };
  const z = (i: Partial<WoodConnectionInput>) => { const r = runWoodConnection({ ...joint, ...i }); if (!r.detail) throw new Error(r.issues.map((x) => x.message).join(" ")); return r.detail; };

  it("gives both the shorter bearing length and the weaker wood", () => {
    // AWC's Table 12F: 3/4 in. bolt, 3-1/2 in. main, 1-1/2 in. sides, G 0.50: 2,400 lb.
    expect(Math.round(z({}).z / 10) * 10).toBe(2400);
    expect(z({ other_side: side(3.5) }).z).toBeCloseTo(z({}).z, 9);
    expect(z({ side: side(3.5), other_side: side(1.5) }).z).toBeCloseTo(z({}).z, 9);
    expect(z({ other_side: side(3.5, 0.42) }).z).toBeCloseTo(z({ side: side(1.5, 0.42) }).z, 9);
  });

  it("adds the two up for how a row shares its load, and for the bolt's length", () => {
    const cg = (i: Partial<WoodConnectionInput>) => z({ per_row: 4, ...i }).factors.cg;
    // 1.5 + 1.5 in. of side wood against 3.5: 3/3.5. With 2 in. more on one side: 3.5/5.
    expect(cg({})).toBeCloseTo(groupActionFactor({ n: 4, spacingIn: 3, diameterIn: 0.75, mainStiffness: 1.6e6 * 3.5 * 7.25, sideStiffness: 1.6e6 * 3 * 7.25, metalSide: false }), 9);
    expect(cg({ other_side: side(3.5) })).toBeCloseTo(groupActionFactor({ n: 4, spacingIn: 3, diameterIn: 0.75, mainStiffness: 1.6e6 * 3.5 * 7.25, sideStiffness: 1.6e6 * 5 * 7.25, metalSide: false }), 9);
    expect(() => z({ other_side: side(3.5), fastener: { ...joint.fastener, length_in: 8 } })).toThrow(/8\.00 in\. long and the members are 8\.50 in\. thick/);
  });

  it("reads the spacing between rows from both sides' total thickness, not twice the thinner", () => {
    // Across the grain (12.5.1.3), (5l + 10D)/8: l is 3 in. with two 1-1/2 in. sides, 2.81 in.; 3.5 in. with one of 3-1/2, 3.13 in.
    const across = (m: ReturnType<typeof side>) => ({ ...m, load_to_grain_deg: 90 });
    const rows = { main: across(side(3.5)), side: across(side(1.5)), rows: 2, layout: { ...joint.layout!, loaded_edge_in: 4, unloaded_edge_in: 4, row_spacing_in: 3 } };
    expect(z(rows).z).toBeGreaterThan(0);
    expect(() => z({ ...rows, other_side: across(side(3.5)) })).toThrow(/3\.1[23]/);
  });

  it("is for bolts in double shear, and not for steel one side and wood the other", () => {
    expect(() => z({ shear: "single", other_side: side(3.5) })).toThrow(/double shear/);
    expect(() => z({ other_side: { material: "steel", thickness_in: 0.25, dowel_bearing_psi: 87_000, property_source: "SAMPLE", load_to_grain_deg: 0 } })).toThrow(/One steel side member and one of wood/);
  });
});
