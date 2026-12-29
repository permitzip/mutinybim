// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { CONDUCTOR_SIZES, q, type NecEdition } from "@permitzip/bim-calc";
import { isLiveElement, measureElement, type ModelState } from "@permitzip/bim-kernel";
import type { PackReadDef } from "@permitzip/bim-kernel/packs";
import { addMoney, measure, measureIn, money, multiplyMoney, UnitError, type MoneyAmount } from "@permitzip/bim-units";
import { modelCodeOutsideNec } from "../connections/recorded-code";
import { recordedNec } from "./modeled-fill";
import { conductorAmpacity, effectiveImpedance, installedConduitFill, isStandardRating, protection, voltageDrop } from "./nec";

// Alternatives are complete inventories of ordinary two-wire circuits on
// proposed runs. A template contributes only its measured length. Neither
// its installed size nor the circuits already in it are design inputs.
const id = z.string().trim().min(1).max(200);
const size = z.enum(CONDUCTOR_SIZES);
const metric = z.int().positive();
const quoted = z.int().nonnegative().optional();
const rate = { materialMinorPerM: quoted, laborMinorPerM: quoted };
const group = z.strictObject({
  segmentIds: z.array(id).min(1).max(64),
  extraLengthM: z.number().nonnegative().optional(),
  metric,
  circuits: z.array(z.strictObject({ id, size })).min(1).max(24),
});
const input = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/),
  rateSource: z.string().trim().min(1).max(400),
  wastePct: z.number().min(0).max(100),
  ambientC: z.number().min(-40).max(85),
  terminalC: z.union([z.literal(60), z.literal(75)]),
  maxDropPct: z.number().positive().max(100),
  circuits: z.array(z.strictObject({
    id, breakerA: z.int().min(15).max(100), loadA: z.number().positive(), volts: z.number().positive().max(1000),
    powerFactor: z.number().min(0.5).max(1),
  })).min(1).max(24),
  wire: z.array(z.strictObject({ size, ...rate })).max(32),
  emt: z.array(z.strictObject({ metric, ...rate })).max(32),
  alternatives: z.array(z.strictObject({
    id, hardwareMinor: quoted, laborMinor: quoted, groups: z.array(group).min(1).max(24),
  })).min(2).max(12),
});
type Study = z.infer<typeof input>;
type Alternative = Study["alternatives"][number];
type Group = Alternative["groups"][number];
type Rate = Study["wire"][number] | Study["emt"][number];
type Model = Pick<ModelState, "elements">;

function takeLength(model: Model, g: Group): number | null {
  if (new Set(g.segmentIds).size !== g.segmentIds.length) return null;
  let length = g.extraLengthM ?? 0;
  for (const key of g.segmentIds) {
    const segment = model.elements[key];
    if (!isLiveElement(segment) || segment.kind !== "run_segment" || segment.domain !== "conduit") return null;
    const m = measureElement(model.elements, segment)?.values["qto.length"];
    if (m === undefined || !Number.isFinite(m) || m <= 0) return null;
    length += m;
  }
  return Number.isFinite(length) && length <= 3048 ? length : null;
}

function screen(model: Model, nec: NecEdition, spec: Study, option: Alternative) {
  const issues: string[] = [];
  const remaining = new Map(spec.circuits.map(c => [c.id, c]));
  const lines: { item: string; lengthM: number; purchaseM: number; material: MoneyAmount; labor: MoneyAmount }[] = [];
  function extend(item: string, lengthM: number, rate?: Rate) {
    if (rate?.laborMinorPerM === undefined || rate.materialMinorPerM === undefined) {
      issues.push(`Missing material or installation rate for ${item}.`);
      return;
    }
    const purchaseM = lengthM * (1 + spec.wastePct / 100);
    const material = multiplyMoney(money(rate.materialMinorPerM, spec.currency), purchaseM);
    const labor = multiplyMoney(money(rate.laborMinorPerM, spec.currency), lengthM);
    lines.push({ item, lengthM, purchaseM, material, labor });
  }
  const groups = option.groups.map((g, index) => {
    const lengthM = takeLength(model, g);
    const label = `Run ${index + 1}`;
    if (lengthM === null) issues.push(`${label}: select distinct measurable conduit segments up to 10,000 ft total.`);
    else extend(`${label} EMT ${g.metric}`, lengthM, spec.emt.find(t => t.metric === g.metric));
    const currentCarrying = 2 * g.circuits.length;
    // Each circuit has two current-carrying wires and its own full-size
    // equipment ground. The latter affects fill and price only.
    const fill = installedConduitFill(nec, "emt", g.metric, g.circuits.map(c => ({
      size: c.size, insulation: "THHN", count: 3, role: c.id,
    })));
    if (fill.status !== "within_limit") issues.push(`${label}: EMT fill ${fill.status}.`);
    const circuits = g.circuits.map(({ id, size }) => {
      const c = remaining.get(id);
      remaining.delete(id);
      const amp = conductorAmpacity(nec, {
        size, material: "copper", insulationTempC: 90, terminalTempC: spec.terminalC,
        ambientC: spec.ambientC, currentCarrying,
      });
      if (!c) issues.push(`${label}: unknown or repeated circuit ${id}.`);
      else if (amp.allowable === null || !protection(nec, size, "copper", amp.allowable, c.breakerA, true).ok) {
        issues.push(`${id}: check adjusted ampacity and breaker protection.`);
      }
      if (lengthM !== null) extend(`${id} Cu THHN ${size}`, 3 * lengthM, spec.wire.find(t => t.size === size));
      const z9 = c && effectiveImpedance(nec, size, "copper", "steel", c.powerFactor);
      const dropPct = c && z9 && lengthM !== null
        ? voltageDrop(z9.ze, q(c.loadA, "A"), q(measureIn(measure("length", lengthM, "m"), "ft"), "ft"), q(c.volts, "V"), 1).pct
        : null;
      if (dropPct === null || !Number.isFinite(dropPct) || dropPct > spec.maxDropPct) issues.push(`${id}: check voltage drop.`);
      return { id, size, allowableA: amp.allowable, dropPct, adjustment: amp.adjustmentFactor };
    });
    return { metric: g.metric, currentCarrying, lengthM, fill: fill.status, fillPct: fill.status === "unverified" ? null : fill.usedPct, circuits };
  });
  if (remaining.size) issues.push(`Omitted circuits: ${[...remaining.keys()].join(", ")}.`);
  let total: MoneyAmount | null = null;
  if (option.hardwareMinor === undefined || option.laborMinor === undefined) {
    issues.push("Supply fittings and supports plus their installation and any fixed labor.");
  } else if (!issues.length) {
    total = addMoney(money(option.hardwareMinor, spec.currency), money(option.laborMinor, spec.currency));
    for (const line of lines) total = addMoney(total, addMoney(line.material, line.labor));
  }
  return { id: option.id, total, issues, groups, lines, hardwareMinor: option.hardwareMinor, laborMinor: option.laborMinor };
}

const distinct = (items: readonly (string | number)[]) => new Set(items).size === items.length;

/** Read only. Rates belong to this comparison and never to the model. */
export function compareRacewayCosts(model: Model, request: unknown) {
  const parsed = input.safeParse(request);
  if (!parsed.success) return { refused: `Check raceway options at ${parsed.error.issues[0]?.path.join(".")}.` };
  const spec = parsed.data;
  const nec = recordedNec(model.elements);
  if (!nec || modelCodeOutsideNec(model)) return { refused: "Confirm one supported NEC edition. Check amendments separately." };
  if (!distinct(spec.circuits.map(c => c.id)) || !distinct(spec.alternatives.map(a => a.id)) ||
      !distinct(spec.wire.map(w => w.size)) || !distinct(spec.emt.map(t => t.metric))) {
    return { refused: "Use distinct circuit and alternative IDs and one rate per size." };
  }
  if (spec.circuits.some(c => !isStandardRating(nec, c.breakerA) || c.loadA > c.breakerA)) {
    return { refused: "Check each design load and standard breaker rating." };
  }
  // Bound work independently of the model size, even for malformed options.
  if (spec.alternatives.some(a => a.groups.reduce((n, g) => n + g.circuits.length, 0) > 24)) {
    return { refused: "Each option may place at most 24 circuits." };
  }
  try {
    const alternatives = spec.alternatives.map(a => screen(model, nec, spec, a));
    const ranked = alternatives.flatMap(a => a.total ? [{ id: a.id, minor: a.total.minor }] : []);
    ranked.sort((a, b) => a.minor - b.minor);
    return {
      edition: nec.edition, rateSource: spec.rateSource, currency: spec.currency, alternatives,
      winner: ranked[0]?.id ?? null,
      basis: "Declared two-wire alternatives only. Check site conditions, path continuity, supports and all other loads separately.",
    };
  } catch (error) {
    if (error instanceof UnitError) return { refused: "Check the length and price range." };
    throw error;
  }
}

export const RACEWAY_COST_READ: PackReadDef = {
  id: "electrical.raceway_cost",
  label: "Compare installed raceway costs with conduit takeoff, conductor adjustment and voltage drop",
  run(model, request, scope) {
    if (!scope?.holdsAll("run_segment") || !scope.holdsAll("determination")) {
      return { refused: "Include run_segment and determination in reads.kinds for raceway alternatives." };
    }
    return compareRacewayCosts(model, request);
  },
};
