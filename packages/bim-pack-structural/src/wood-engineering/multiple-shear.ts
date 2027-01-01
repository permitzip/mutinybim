// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import type { CalcStep, CalcValue } from "../aci-concrete";
import { measure, say, type WordSystem } from "../calc-words";
import { fastenerGeometry, woodConnectionInputSchema } from "../wood-connection/connection-calc";
import { dowelBearingStrength, groupActionFactor, reductionTerm, yieldValues, type YieldMode } from "../wood-connection/dowel";
import { n0, n2, n3, nds, needed, runToNds, stated, statics, WorstChecks, type Worked } from "./worked";

/**
 * `struct.wood_multiple_shear`: bolts through four to nine members, wood or
 * steel, all pulling along one line.
 *
 * Each place where two members meet is a shear plane. Every plane is worked
 * out as a single shear connection of the two members beside it, and the
 * lowest value of them all is the value of each plane (NDS 2018 12.3.9).
 *
 * That rule assumes every plane carries the same share. They only do where
 * the members' loads run 1, 2, 2, 1. So the engineer states each member's
 * load, and the force in each plane is the sum of the loads on one side of it.
 *
 * An inner wood member bears against two planes at once, which a single shear
 * connection of two members doesn't see. Its whole load is held to crushing
 * over its whole thickness as well.
 */

export const WOOD_MULTIPLE_SHEAR_CALC_ID = "struct.wood_multiple_shear";
export const WOOD_MULTIPLE_SHEAR_VERSION = "1.0.0";

const shape = woodConnectionInputSchema.shape;
const bolt = z.strictObject({
  diameter_in: shape.fastener.shape.diameter_in,
  /** Where threads bear on a member or sit at a shear plane (12.3.7). */
  root_diameter_in: shape.fastener.shape.root_diameter_in,
  length_in: shape.fastener.shape.length_in,
  bending_yield_psi: shape.fastener.shape.bending_yield_psi,
  source: shape.fastener.shape.source,
});
const member = shape.main.extend({
  name: z.string(needed("the member's name")).trim().min(1).max(60),
  load_lb: z.number(needed("load_lb: the load this member brings to the bolts, in pounds, positive one way along the line of load and negative the other")).finite().min(-1_000_000).max(1_000_000),
});

export const woodMultipleShearInputSchema = z.strictObject({
  mark: shape.mark, nds: shape.nds, bolt,
  /** In order along the bolt. */
  members: z.array(member, needed("members: every member the bolts go through, in order")).min(4, "Two or three members are single or double shear: use struct.wood_connection").max(9),
  rows: shape.rows, per_row: shape.per_row,
  layout: shape.layout.unwrap(),
  load_source: shape.load_source, load_duration_factor: shape.load_duration_factor,
  service: shape.service, wet_factor_lateral: shape.wet_factor_lateral,
}).superRefine((v, ctx) => {
  const bad = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (v.bolt.diameter_in < 0.25) bad(["bolt", "diameter_in"], "Bolts are 1/4 in. and larger");
  if (v.bolt.root_diameter_in !== undefined && v.bolt.root_diameter_in > v.bolt.diameter_in) bad(["bolt", "root_diameter_in"], "The root is not larger than the diameter");
  v.members.forEach((m, k) => {
    if (m.material === "sawn_or_glulam" && m.specific_gravity === undefined) bad(["members", k, "specific_gravity"], "State the specific gravity (Table 12.3.3A) and its source");
    if (m.material === "sawn_or_glulam" && m.dowel_bearing_psi !== undefined) bad(["members", k, "dowel_bearing_psi"], "Leave this out for sawn lumber and glulam: it is worked out from the specific gravity");
    if (m.material !== "sawn_or_glulam" && m.dowel_bearing_psi === undefined) bad(["members", k, "dowel_bearing_psi"], m.material === "steel" ? "State the steel's dowel bearing strength and its source" : "Composite lumber takes its maker's dowel bearing strength (12.3.3.3): state it with its source");
    if (m.material === "steel" && v.members[k + 1]?.material === "steel") bad(["members", k + 1, "material"], "Two steel plates side by side meet in a steel connection, which this doesn't cover");
    if (v.per_row > 1 && (m.e_psi === undefined || m.gross_area_in2 === undefined)) bad(["members", k, "e_psi"], "More than one bolt in a row shares load by the members' stiffness (11.3.6): state E and the gross area");
  });
  const most = Math.max(...v.members.map((m) => Math.abs(m.load_lb)));
  const left = v.members.reduce((t, m) => t + m.load_lb, 0);
  if (most === 0) bad(["members"], "Give the members some load");
  else if (Math.abs(left) > 0.001 * most) bad(["members"], `The members' loads leave ${Math.abs(left) < 1 ? Number(Math.abs(left).toPrecision(3)) : n0(Math.abs(left))} lb with nothing to hold it: they have to add up to zero`);
  if (v.per_row > 1 && v.layout.spacing_in_row_in === undefined) bad(["layout", "spacing_in_row_in"], "State the spacing between bolts in a row");
  if (v.rows > 1 && v.layout.row_spacing_in === undefined) bad(["layout", "row_spacing_in"], "State the spacing between rows");
  if (v.service === "other" && v.wet_factor_lateral === undefined) bad(["wet_factor_lateral"], "State the wet service factor from Table 11.3.3");
  if (v.service === "dry" && v.wet_factor_lateral !== undefined) bad(["service"], "Set service to other to use a wet service factor");
});
export type WoodMultipleShearInput = z.input<typeof woodMultipleShearInputSchema>;
type Parsed = z.output<typeof woodMultipleShearInputSchema>;

export interface ShearPlane {
  /** The two members that meet here, by name. */
  readonly between: readonly [string, string];
  /** On the whole group. */
  readonly forceLb: number;
  /** One bolt's reference value here alone. */
  readonly z: number;
  readonly mode: YieldMode;
}
export interface WoodMultipleShearResult {
  readonly planes: readonly ShearPlane[];
  /** One bolt, one plane: the lowest of the planes, adjusted. */
  readonly zAdjusted: number;
  readonly cg: number;
  readonly cDelta: number;
}

export function woodMultipleShear(i: Parsed): Worked<WoodMultipleShearResult> | string {
  const b = i.bolt, count = i.rows * i.per_row, d = b.root_diameter_in ?? b.diameter_in;
  const total = i.members.reduce((t, m) => t + m.thickness_in, 0);
  if (b.length_in < total) return `The bolt is ${n2(b.length_in)} in. long and the members are ${n2(total)} in. thick (12.1.3).`;
  const fe = (m: Parsed["members"][number]) => m.dowel_bearing_psi ?? dowelBearingStrength(m.specific_gravity ?? 0, b.diameter_in, m.load_to_grain_deg);
  const wood = i.members.filter((m) => m.material !== "steel");
  // l/D reads the lesser of what pulls one way and what pulls the other, as the main and side members of a double shear joint.
  // A member with no applied force still forms shear planes. It belongs to
  // neither load direction when grouping thicknesses and axial stiffness.
  const loaded = [i.members.filter(m => m.load_lb > 0), i.members.filter(m => m.load_lb < 0)] as const;
  const through = loaded.map(side => side.filter(m => m.material !== "steel").reduce((t, m) => t + m.thickness_in, 0)).filter((t) => t > 0);
  const geometry = fastenerGeometry({ layout: i.layout, diameterIn: b.diameter_in, rows: i.rows, per_row: i.per_row, members: i.members, bearingIn: through.length ? Math.min(...through) : wood.reduce((t, m) => t + m.thickness_in, 0) });
  if (geometry.refusals.length) return geometry.refusals.map((r) => `${r.message} (${r.clause})`).join(" ");

  let sum = 0;
  const pairs = i.members.slice(1).map((next, k) => {
    const at = i.members[k] as Parsed["members"][number];
    sum += at.load_lb;
    // Steel goes in as the side member, as in struct.wood_connection.
    const [main, side] = at.material === "steel" ? [next, at] : [at, next];
    const angle = Math.max(...[main, side].map((m) => (m.material === "steel" ? 0 : m.load_to_grain_deg)));
    const y = yieldValues({ shear: "single", diameterIn: d, nominalIn: b.diameter_in, fybPsi: b.bending_yield_psi, mainBearingIn: main.thickness_in, sideBearingIn: side.thickness_in, femPsi: fe(main), fesPsi: fe(side), thetaMaxDeg: angle });
    return { at, next, metal: side.material === "steel", plane: { between: [at.name, next.name] as const, forceLb: Math.abs(sum), z: y.z, mode: y.mode } };
  });
  const planes: readonly ShearPlane[] = pairs.map((p) => p.plane);
  const low = planes.reduce((a, p) => (p.z < a.z ? p : a));

  // How the bolts of a row share, by the members' stiffness: the least of each pair, and of everything that pulls one way against the rest.
  const ea = (m: Parsed["members"][number]) => (m.e_psi ?? 0) * (m.gross_area_in2 ?? 0);
  const stiffness = (side: 0 | 1) => loaded[side].reduce((t, m) => t + ea(m), 0);
  const share = (one: number, two: number, metalSide: boolean) => groupActionFactor({ n: i.per_row, spacingIn: i.layout.largest_spacing_in_row_in ?? i.layout.spacing_in_row_in ?? 0, diameterIn: b.diameter_in, mainStiffness: one, sideStiffness: two, metalSide });
  const cg = i.per_row > 1 ? Math.min(...pairs.map((p) => share(ea(p.at), ea(p.next), p.metal)), share(stiffness(0), stiffness(1), loaded.some(side => side.some(m => m.material === "steel")))) : 1;
  const factors = i.load_duration_factor * (i.wet_factor_lateral ?? 1) * cg * geometry.factor;
  const zAdjusted = low.z * factors;

  const checks = new WorstChecks();
  const yields = [nds("12.3.9", "multiple shear connections"), nds("12.3.1", "yield limit equations"), nds("Table 11.3.1", "connection adjustment factors")];
  const lb = (v: number) => measure(v, "lb", 0);
  for (const p of planes) {
    const each = p.forceLb / count;
    checks.add({ key: "plane", label: "Bolt at the most loaded shear plane", utilisation: each / zAdjusted, cite: [...yields, statics("the loads on one side of the plane")], ...say((w) => w`${lb(each)} lb on each bolt between ${p.between[0]} and ${p.between[1]} vs Z' ${lb(zAdjusted)} lb`) });
  }
  const turn = Math.max(...wood.map((m) => m.load_to_grain_deg));
  i.members.forEach((m, k) => {
    if (m.material === "steel" || k === 0 || k === i.members.length - 1) return;
    const each = Math.abs(m.load_lb) / count, limit = ((d * m.thickness_in * fe(m)) / reductionTerm("Im", d, b.diameter_in, turn)) * factors;
    checks.add({ key: "inner_bearing", label: "Inner member crushing over its whole thickness", utilisation: each / limit, cite: [nds("Table 12.3.1A", "yield limit equations"), statics("an inner member bears at both its planes")], ...say((w) => w`${lb(each)} lb from each bolt on ${m.name} vs ${lb(limit)} lb`) });
  });
  const v = (key: string, label: string, value: CalcValue["value"], unit: CalcValue["unit"], cite = yields): CalcValue => ({ key, label, value, unit, cite });
  const steps: CalcStep[] = [
    { label: "Shear planes", detail: planes.map((p) => `${p.between[0]} to ${p.between[1]}: ${n0(p.forceLb)} lb, Z ${n0(p.z)} lb in mode ${p.mode}`).join("; ") + ` (${i.load_source})`, cite: [...yields, stated("Stated loads", i.load_source)] },
    { label: "Value of one bolt at one plane", detail: `The lowest, ${n0(low.z)} lb, x CD ${n2(i.load_duration_factor)} x CM ${n2(i.wet_factor_lateral ?? 1)} x Cg ${n3(cg)} x geometry ${n3(geometry.factor)} = ${n0(zAdjusted)} lb`, cite: yields },
  ];
  return {
    name: i.mark ?? "Bolted joint", checks: checks.list(), open: [],
    notes: ["12.3.9 and its rule for the lowest plane were written from the method's published description, not read in the licensed text here. Compare them with the 2018 NDS."],
    values: [
      v("shear_planes", "Shear planes", planes.length, "1"), v("plane_force_lb", "Largest force in one plane, on the group", Math.round(Math.max(...planes.map((p) => p.forceLb)) * 10) / 10, "lbf", [statics("the loads on one side of the plane")]),
      v("z_reference", "Lowest reference value Z, one bolt at one plane", Math.round(low.z * 10) / 10, "lbf"), v("yield_mode", "Yield mode there", low.mode, null),
      v("z_adjusted", "Adjusted value Z', one bolt at one plane", Math.round(zAdjusted * 10) / 10, "lbf"),
    ],
    steps, detail: { planes, zAdjusted, cg, cDelta: geometry.factor },
  };
}

export const WOOD_MULTIPLE_SHEAR_NOTICE = "A design aid, not a finding of NDS compliance. Compare the members' loads, the order they're stacked in, every stated value and each result with the project's own calculations before relying on it.";
export const WOOD_MULTIPLE_SHEAR_NOT_CHECKED = "Not checked: the wood members themselves (net section, tear-out and shear at the bolts, struct.wood_connected_member), tension across the grain, the steel plates, members whose loads don't run along one line, bolt tension and washers, slip, and fire.";
export const runWoodMultipleShear = (raw: unknown, units: WordSystem = "imperial"): CalcOutput<WoodMultipleShearResult | null> => runToNds(woodMultipleShearInputSchema, raw, WOOD_MULTIPLE_SHEAR_CALC_ID, WOOD_MULTIPLE_SHEAR_NOTICE, WOOD_MULTIPLE_SHEAR_NOT_CHECKED, woodMultipleShear, units);

const ply = (name: string, thickness_in: number, load_lb: number) => ({ name, material: "sawn_or_glulam" as const, thickness_in, specific_gravity: 0.5, property_source: "SAMPLE: NDS Table 12.3.3A", load_to_grain_deg: 0, e_psi: 1_600_000, gross_area_in2: thickness_in * 7.25, load_lb });
export const WOOD_MULTIPLE_SHEAR_EXAMPLE: WoodMultipleShearInput = {
  mark: "Bottom chord splice", nds: { edition: "2018", source_reference: "SAMPLE: the project's NDS Code of Record, for the worked example" },
  bolt: { diameter_in: 0.75, length_in: 9, bending_yield_psi: 45_000, source: "SAMPLE: ASTM A307 bolt, NDS Appendix Table I1" },
  members: [ply("splice A", 1.5, 2000), ply("chord A", 1.5, -4000), ply("splice B", 1.5, 4000), ply("chord B", 1.5, -4000), ply("splice C", 1.5, 2000)],
  rows: 2, per_row: 2,
  layout: { end_distance_in: 5.25, end_loading: "tension", spacing_in_row_in: 3, row_spacing_in: 3, loaded_edge_in: 2.125, unloaded_edge_in: 2.125, softwood: true },
  load_source: "SAMPLE loads, each way adding to 8,000 lb", load_duration_factor: 1.15, service: "dry",
};

export const WOOD_MULTIPLE_SHEAR_CALC = defineCalc({
  id: WOOD_MULTIPLE_SHEAR_CALC_ID, version: WOOD_MULTIPLE_SHEAR_VERSION, domain: "struct",
  title: "Bolts through four or more members (NDS 2018)",
  summary: "Bolts through four to nine members, wood or steel plates, all pulling along one line, by the 2018 NDS. Every shear plane is worked out as a single shear connection and the lowest value is used at each. The engineer states the load of each member, in order, so the force in each plane is known and not assumed equal. Each inner wood member is also held to crushing over its whole thickness. Members whose loads don't add up to zero, distances under the least allowed, and a project under another NDS edition are refused.",
  codeFamily: null, needsModel: false, input: woodMultipleShearInputSchema, example: WOOD_MULTIPLE_SHEAR_EXAMPLE,
  run: (input) => runWoodMultipleShear(input),
});
