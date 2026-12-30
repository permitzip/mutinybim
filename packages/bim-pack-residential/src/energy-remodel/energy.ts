// SPDX-License-Identifier: Apache-2.0
import { asRoof } from "@permitzip/bim-pack-architecture";
import {
  activePackSet,
  defineCalc,
  type ProvisionSetRow,
  type RuleDef,
} from "@permitzip/bim-pack/runtime";
import {
  elementsOfKind,
  type BimElement,
  type ModelState,
  type Wall,
} from "@permitzip/bim-kernel";
import { qty, to } from "@permitzip/bim-units";
import { z } from "zod";
import { DECK_PARAM } from "../decks/parameters";
import { liveOpeningWorldPoint, readBooleanValue, readNumberValue, stands, type Elements } from "../geometry";
import { ARCH_ROOF_KIND, ARCH_SHARED_PARAM, RESIDENTIAL_PACK_ID } from "../ids";
import { chainParameters, chooseProvisionSet } from "../provisions/amendments";
import { emitFinding, round2, round4 } from "../shared";
import {
  ENERGY_ENVELOPE_VOCABULARY_ID,
  ENERGY_REMODEL_CALC_ID,
  ENERGY_REMODEL_LINT,
  ENERGY_REMODEL_PARAM,
  ENERGY_SCREENING_NOTICE,
  ENERGY_SCREENING_PROVISION_SET_ID,
  readOccupancyScope,
} from "./parameters";

/**
 * Screening defaults only — no IECC/ORSC code tables are copied here.
 * Override any reference parameter through an amended provision set
 * (`base: "residential_energy_screening"`) matched by jurisdiction and code of record.
 */
export const RESIDENTIAL_ENERGY_PROVISION_SET: ProvisionSetRow["set"] = {
  schema: 1,
  id: ENERGY_SCREENING_PROVISION_SET_ID,
  label: "Residential Energy Envelope (IECC R402 Screening Defaults)",
  version: "1",
  instrument: "IECC",
  edition: "2021",
  source: ENERGY_SCREENING_NOTICE,
  tables: [],
  facts: [],
  derived: [],
  exceptions: [],
  overall: [],
  parameters: [
    { name: "ref_window_u_factor", label: "Screening reference window U-factor", value: 0.3, unit: "Btu/h.ft2.degF", section: "R402 (screening)" },
    { name: "ref_door_u_factor", label: "Screening reference exterior door U-factor", value: 0.2, unit: "Btu/h.ft2.degF", section: "R402 (screening)" },
    { name: "ref_skylight_u_factor", label: "Screening reference skylight U-factor", value: 0.55, unit: "Btu/h.ft2.degF", section: "R402 (screening)" },
    { name: "ref_wall_u_factor", label: "Screening reference above-grade wall U-factor", value: 0.045, unit: "Btu/h.ft2.degF", section: "R402 (screening)" },
    { name: "ref_wall_min_r", label: "Screening reference wall nominal R-value", value: 20, unit: "h.ft2.degF/Btu", section: "R402 (screening)" },
    { name: "ref_ceiling_u_factor", label: "Screening reference ceiling/roof U-factor", value: 0.026, unit: "Btu/h.ft2.degF", section: "R402 (screening)" },
    { name: "ref_ceiling_min_r", label: "Screening reference ceiling/roof nominal R-value", value: 49, unit: "h.ft2.degF/Btu", section: "R402 (screening)" },
    { name: "ref_floor_u_factor", label: "Screening reference crawlspace floor U-factor", value: 0.033, unit: "Btu/h.ft2.degF", section: "R402 (screening)" },
    { name: "ref_floor_min_r", label: "Screening reference crawlspace floor nominal R-value", value: 30, unit: "h.ft2.degF/Btu", section: "R402 (screening)" },
    { name: "ref_slab_edge_min_r", label: "Screening reference unheated slab-edge R-value", value: 10, unit: "h.ft2.degF/Btu", section: "R402 (screening)" },
    { name: "ref_slab_heated_min_r", label: "Screening reference heated slab-edge R-value", value: 15, unit: "h.ft2.degF/Btu", section: "R402 (screening)" },
    { name: "ref_slab_f_factor", label: "Screening reference unheated slab F-factor", value: 0.73, unit: "Btu/h.ft.degF", section: "R402.1.5 (screening)" },
    { name: "ref_slab_heated_f_factor", label: "Screening reference heated slab F-factor", value: 0.55, unit: "Btu/h.ft.degF", section: "R402.1.5 (screening)" },
  ],
  provisions: [
    {
      id: "residential_envelope_ua",
      label: "Residential envelope prescriptive or Total UA tradeoff screening",
      short: "Envelope UA",
      section: "R402.1.5",
      warn: true,
      cases: [
        {
          when: "{envelope.conditioned} = true",
          then: "required",
          reason: "Conditioned residential envelope elements must meet prescriptive screening defaults or pass Total UA tradeoff.",
          section: "R402.1.5",
        },
        { then: "not_required" },
      ],
    },
  ],
  not_checked: [
    "No climate-zone-specific IECC/ORSC tables are embedded; supply project-adopted U/R/F-factors and verify local energy code / ORSC for permit work.",
    "Air leakage (ACH50), duct tightness, and mechanical efficiency are outside envelope UA screening.",
  ],
};

export const ENERGY_REMODEL_PROVISIONS: readonly ProvisionSetRow[] = [
  { vocabulary: ENERGY_ENVELOPE_VOCABULARY_ID, set: RESIDENTIAL_ENERGY_PROVISION_SET },
];

export interface EnergyThresholds {
  readonly provisionSetId: string;
  readonly provisionLabel: string;
  readonly jurisdictionMatched: string | null;
  readonly notes: readonly string[];
  readonly notice: string;
  readonly windowMaxU: number;
  readonly doorMaxU: number;
  readonly skylightMaxU: number;
  readonly wallMaxU: number;
  readonly wallMinR: number;
  readonly ceilingMaxU: number;
  readonly ceilingMinR: number;
  readonly floorMaxU: number;
  readonly floorMinR: number;
  readonly slabEdgeMinR: number;
  readonly slabHeatedMinR: number;
  readonly slabFFactor: number;
  readonly slabHeatedFFactor: number;
}

/**
 * Residential energy screening thresholds: the base defaults, or the
 * `residential.energy_envelope` amendment of them for the model's recorded code
 * of record and jurisdiction.
 */
export function resolveEnergyThresholds(model?: Pick<ModelState, "elements">): EnergyThresholds {
  const { chosen, chain, jurisdiction, notes } = chooseProvisionSet(activePackSet(), model ?? null, ENERGY_ENVELOPE_VOCABULARY_ID, ["energy", "residential"], RESIDENTIAL_ENERGY_PROVISION_SET);
  const params = chainParameters(chain);
  const limit = (name: string): number => {
    const value = params.get(name);
    if (value === undefined) throw new Error(`${ENERGY_SCREENING_PROVISION_SET_ID} has no ${name}.`);
    return value;
  };
  return {
    provisionSetId: chosen.id,
    provisionLabel: chosen.label,
    jurisdictionMatched: jurisdiction,
    notes,
    notice: notes.length > 0 ? `${ENERGY_SCREENING_NOTICE}. ${notes.join(" ")}` : ENERGY_SCREENING_NOTICE,
    windowMaxU: limit("ref_window_u_factor"),
    doorMaxU: limit("ref_door_u_factor"),
    skylightMaxU: limit("ref_skylight_u_factor"),
    wallMaxU: limit("ref_wall_u_factor"),
    wallMinR: limit("ref_wall_min_r"),
    ceilingMaxU: limit("ref_ceiling_u_factor"),
    ceilingMinR: limit("ref_ceiling_min_r"),
    floorMaxU: limit("ref_floor_u_factor"),
    floorMinR: limit("ref_floor_min_r"),
    slabEdgeMinR: limit("ref_slab_edge_min_r"),
    slabHeatedMinR: limit("ref_slab_heated_min_r"),
    slabFFactor: limit("ref_slab_f_factor"),
    slabHeatedFFactor: limit("ref_slab_heated_f_factor"),
  };
}

const uaComponentSchema = z
  .strictObject({
    id: z.string().min(1).max(80),
    category: z.enum(["wall", "window", "door", "skylight", "ceiling", "floor"]),
    area_ft2: z.number().positive(),
    u_factor: z.number().positive().optional(),
    r_value: z.number().positive().optional(),
    reference_u_factor: z.number().positive().optional(),
    note: z.string().max(160).optional(),
  })
  .refine((c) => c.u_factor !== undefined || c.r_value !== undefined, {
    message: "Supply either u_factor or r_value for each envelope component.",
  });

const uaSlabSchema = z.strictObject({
  id: z.string().min(1).max(80),
  perimeter_ft: z.number().positive(),
  heated: z.boolean().default(false),
  f_factor: z.number().positive().optional(),
  reference_f_factor: z.number().positive().optional(),
  edge_r_value: z.number().positive().optional(),
});

export const energyUaTradeoffInput = z.strictObject({
  climate_zone: z.string().min(1).max(32).optional(),
  components: z.array(uaComponentSchema).min(1).max(200),
  slabs: z.array(uaSlabSchema).max(40).default([]),
});

export type EnergyUaTradeoffInput = z.output<typeof energyUaTradeoffInput>;

/** Worked example: slightly higher window U-factor offset by higher attic and wall insulation. */
export const ENERGY_UA_TRADEOFF_EXAMPLE: z.input<typeof energyUaTradeoffInput> = {
  climate_zone: "4C",
  components: [
    { id: "ext-walls", category: "wall", area_ft2: 1400, r_value: 25, reference_u_factor: 0.045, note: "2x6 R-21 + CI R-4" },
    { id: "windows", category: "window", area_ft2: 260, u_factor: 0.34, reference_u_factor: 0.3 },
    { id: "front-door", category: "door", area_ft2: 21, u_factor: 0.18, reference_u_factor: 0.2 },
    { id: "attic-ceiling", category: "ceiling", area_ft2: 1600, r_value: 60, reference_u_factor: 0.026 },
    { id: "crawl-floor", category: "floor", area_ft2: 1600, r_value: 30, reference_u_factor: 0.033 },
  ],
  slabs: [],
};

export interface UaLineBreakdown {
  readonly id: string;
  readonly kind: "component" | "slab";
  readonly category: string;
  readonly magnitude: number;
  readonly unitLabel: "ft²" | "ft";
  readonly proposedFactor: number;
  readonly referenceFactor: number;
  readonly uaProposed: number;
  readonly uaReference: number;
  readonly marginPct: number;
}

export interface EnergyUaTradeoffDetail {
  readonly status: "pass" | "fail";
  readonly passes: boolean;
  readonly uaUnit: "Btu/(h·°F)";
  readonly totalUaProposed: number;
  readonly totalUaReference: number;
  readonly marginUa: number;
  readonly marginPct: number;
  readonly climateZone: string | null;
  readonly provisionSetId: string;
  readonly notice: string;
  readonly lines: readonly UaLineBreakdown[];
}

function defaultRefUForCategory(category: z.output<typeof uaComponentSchema>["category"], t: EnergyThresholds): number {
  switch (category) {
    case "wall":
      return t.wallMaxU;
    case "window":
      return t.windowMaxU;
    case "door":
      return t.doorMaxU;
    case "skylight":
      return t.skylightMaxU;
    case "ceiling":
      return t.ceilingMaxU;
    case "floor":
      return t.floorMaxU;
  }
}

export const ENERGY_UA_TRADEOFF_CALC = defineCalc({
  id: ENERGY_REMODEL_CALC_ID,
  version: "1.0.0",
  domain: RESIDENTIAL_PACK_ID,
  title: "Residential Total UA Tradeoff (IECC R402.1.5 method)",
  summary:
    "Compares proposed whole-envelope UA = Σ(U·A) + Σ(F·P) against reference assembly UA targets from stated values or screening defaults. No energy code tables are embedded; verify local energy code / ORSC for permit work.",
  codeFamily: null,
  needsModel: false,
  readsGivenModel: true,
  modelKinds: ["determination"],
  input: energyUaTradeoffInput,
  example: ENERGY_UA_TRADEOFF_EXAMPLE,
  run(raw, ctx) {
    const input = energyUaTradeoffInput.parse(raw);
    const thresholds = resolveEnergyThresholds(ctx.model ?? undefined);
    const lines: UaLineBreakdown[] = [];
    const steps: Array<{ readonly label: string; readonly detail: string; readonly cite: readonly typeof cite[] }> = [];
    const cite = {
      source: "method" as const,
      code: "IECC R402.1.5 Total UA Tradeoff",
      edition: "2021",
      clause: "R402.1.5 (screening)",
      detail: thresholds.notice,
      text: `Total UA sum Σ(U_i·A_i) + Σ(F_slab·P_slab) ≤ Σ(U_ref,i·A_i) + Σ(F_ref·P_slab) — ${thresholds.notice}`,
    };

    let totalUaProposed = 0;
    let totalUaReference = 0;

    for (const c of input.components) {
      const uProp = c.u_factor ?? 1 / (c.r_value ?? 1);
      const uRef = c.reference_u_factor ?? defaultRefUForCategory(c.category, thresholds);
      const uaProp = uProp * c.area_ft2;
      const uaRef = uRef * c.area_ft2;
      const marginPct = uaRef > 0 ? ((uaRef - uaProp) / uaRef) * 100 : 0;
      totalUaProposed += uaProp;
      totalUaReference += uaRef;
      lines.push({
        id: c.id,
        kind: "component",
        category: c.category,
        magnitude: c.area_ft2,
        unitLabel: "ft²",
        proposedFactor: round4(uProp),
        referenceFactor: round4(uRef),
        uaProposed: round2(uaProp),
        uaReference: round2(uaRef),
        marginPct: round2(marginPct),
      });
      steps.push({
        label: `${c.id} (${c.category})`,
        detail: `${c.area_ft2} ft² × U=${round4(uProp)} = ${round2(uaProp)} vs ref U=${round4(uRef)} → ${round2(uaRef)} Btu/(h·°F) (${round2(marginPct)}% margin).`,
        cite: [cite],
      });
    }

    const warnings: Array<{ readonly severity: "error" | "warning" | "info"; readonly message: string; readonly cite: readonly typeof cite[] }> = [];
    for (const s of input.slabs) {
      const fRef = s.reference_f_factor ?? (s.heated ? thresholds.slabHeatedFFactor : thresholds.slabFFactor);
      const fProp = s.f_factor ?? fRef;
      if (s.f_factor === undefined) {
        warnings.push({
          severity: "warning",
          message: `Slab ${s.id}: no explicit F-factor supplied; used screening reference F=${fRef} Btu/(h·ft·°F). ${thresholds.notice}`,
          cite: [cite],
        });
      }
      const uaProp = fProp * s.perimeter_ft;
      const uaRef = fRef * s.perimeter_ft;
      const marginPct = uaRef > 0 ? ((uaRef - uaProp) / uaRef) * 100 : 0;
      totalUaProposed += uaProp;
      totalUaReference += uaRef;
      lines.push({
        id: s.id,
        kind: "slab",
        category: s.heated ? "slab_heated" : "slab",
        magnitude: s.perimeter_ft,
        unitLabel: "ft",
        proposedFactor: round4(fProp),
        referenceFactor: round4(fRef),
        uaProposed: round2(uaProp),
        uaReference: round2(uaRef),
        marginPct: round2(marginPct),
      });
      steps.push({
        label: `${s.id} (${s.heated ? "heated slab" : "slab"})`,
        detail: `${s.perimeter_ft} ft × F=${round4(fProp)} = ${round2(uaProp)} vs ref F=${round4(fRef)} → ${round2(uaRef)} Btu/(h·°F) (${round2(marginPct)}% margin).`,
        cite: [cite],
      });
    }

    const totalUaPropR = round2(totalUaProposed);
    const totalUaRefR = round2(totalUaReference);
    const marginUa = round2(totalUaReference - totalUaProposed);
    const marginPct = totalUaReference > 0 ? round2(((totalUaReference - totalUaProposed) / totalUaReference) * 100) : 0;
    const passes = totalUaProposed <= totalUaReference + 1e-6;
    const status: EnergyUaTradeoffDetail["status"] = passes ? "pass" : "fail";

    const issues = [
      ...warnings,
      ...(!passes
        ? [
            {
              severity: "error" as const,
              message: `Total proposed UA (${totalUaPropR} Btu/(h·°F)) exceeds reference UA (${totalUaRefR} Btu/(h·°F)) by ${round2(totalUaProposed - totalUaReference)} Btu/(h·°F) (${marginPct}% margin). ${thresholds.notice}`,
              cite: [cite],
            },
          ]
        : []),
    ];

    const detail: EnergyUaTradeoffDetail = {
      status,
      passes,
      uaUnit: "Btu/(h·°F)",
      totalUaProposed: totalUaPropR,
      totalUaReference: totalUaRefR,
      marginUa,
      marginPct,
      climateZone: input.climate_zone ?? null,
      provisionSetId: thresholds.provisionSetId,
      notice: thresholds.notice,
      lines,
    };

    return {
      values: [
        { key: "status", label: "Total UA tradeoff status", value: status, unit: null, cite: [cite] },
        // The unit registry represents conductance as power divided by a temperature difference.
        { key: "ua_temperature_difference", label: "Temperature difference for both heat flows", value: 1, unit: "delta_degF", cite: [cite] },
        { key: "total_ua_proposed", label: "Proposed heat flow at ΔT = 1 °F", value: totalUaPropR, unit: "Btu/h", cite: [cite] },
        { key: "total_ua_reference", label: "Reference heat flow at ΔT = 1 °F", value: totalUaRefR, unit: "Btu/h", cite: [cite] },
        { key: "margin_pct", label: "UA margin (positive = pass)", value: marginPct, unit: "%" as const, cite: [cite] },
      ],
      steps,
      issues,
      detail,
    };
  },
});

function hasRecordedUaPass(elements: Elements): boolean {
  for (const { determination: det } of elementsOfKind(elements, "determination")) {
    if (det?.status !== "recorded" || det.subject?.kind !== "model") continue;
    if (det.key === ENERGY_REMODEL_CALC_ID || det.key === "residential.ua_tradeoff_pass") {
      if (det.value === true || det.value === "pass") return true;
    }
  }
  return false;
}

function elementPoint(el: BimElement): { readonly x: number; readonly y: number } {
  if (el.kind === "wall") return { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 };
  const outline = el.kind === "slab" ? el.outline : asRoof(el)?.outline;
  return outline?.[0] ?? { x: 0, y: 0 };
}

function isExteriorWall(elements: Elements, wall: Wall): boolean {
  const scope = readOccupancyScope(elements, wall);
  if (scope === "commercial" || scope === "accessory_garage") return false;
  return readBooleanValue(elements, wall, ARCH_SHARED_PARAM.isExternal) === true;
}

/**
 * Flags conditioned residential exterior envelope elements missing thermal
 * values (U-factor / R-value) or failing prescriptive screening defaults when
 * no whole-building Total UA tradeoff pass is recorded.
 */
export const ENVELOPE_THERMAL_CHECK_RULE: RuleDef = {
  id: ENERGY_REMODEL_LINT.envelopeThermalCheck,
  version: 1,
  pack: RESIDENTIAL_PACK_ID,
  severity: "warning",
  title: "Conditioned residential envelope element missing U-factor/R-value or failing screening target",
  scope: "element",
  kinds: ["wall", "opening", "slab", ARCH_ROOF_KIND],
  reads: ["wall", "opening", "slab", ARCH_ROOF_KIND, "level", "element_type", "determination"],
  run(ctx, el) {
    const elements = ctx.model.elements;
    const scope = readOccupancyScope(elements, el);
    if (scope === "commercial" || scope === "accessory_garage") return;
    if (!stands(elements, el)) return;

    const thresholds = ctx.once("residential.energy.thresholds", () => resolveEnergyThresholds(ctx.model));
    const uaPassed = ctx.once("residential.energy.ua", () => hasRecordedUaPass(elements));
    if (el.kind === "slab" && readBooleanValue(elements, el, DECK_PARAM.isWoodDeck)) return;
    const uSi = readNumberValue(elements, el, ARCH_SHARED_PARAM.thermalTransmittance);
    const rSi = readNumberValue(elements, el, ARCH_SHARED_PARAM.rValue);
    const uFactor = uSi === undefined ? undefined : to(qty("thermal_transmittance", uSi, "W/m2.K"), "Btu/h.ft2.degF");
    const rValue = rSi === undefined ? undefined : to(qty("thermal_resistance_area", rSi, "m2.K/W"), "h.ft2.degF/Btu");
    const flag = (elementIds: readonly string[], at: { readonly x: number; readonly y: number }, problem: string): void =>
      emitFinding(ctx, el, {
        rule: ENERGY_REMODEL_LINT.envelopeThermalCheck,
        severity: "warning",
        elementIds,
        at,
        message: `${problem} (${thresholds.provisionLabel}; ${thresholds.notice}).`,
      });

    if (el.kind === "wall") {
      if (!isExteriorWall(elements, el)) return;
      const pt = elementPoint(el);
      if (uFactor === undefined && rValue === undefined) {
        flag([el.id], pt, `Exterior wall ${el.id} is missing ${ARCH_SHARED_PARAM.thermalTransmittance} or ${ARCH_SHARED_PARAM.rValue}`);
        return;
      }
      if (uaPassed) return;
      const effU = uFactor ?? (rValue !== undefined && rValue > 0 ? 1 / rValue : undefined);
      if (effU !== undefined && effU > thresholds.wallMaxU + 1e-6) {
        flag([el.id], pt, `Exterior wall ${el.id} U-factor ${round4(effU)} exceeds screening target ${thresholds.wallMaxU} Btu/(h·ft²·°F) with no recorded ${ENERGY_REMODEL_CALC_ID} pass`);
      }
      return;
    }

    if (el.kind === "opening") {
      const host = elements[el.hostId];
      if (host?.kind !== "wall" || !isExteriorWall(elements, host)) return;
      const pt = liveOpeningWorldPoint(host, el);
      const label = el.mark ? `${el.openingType} ${el.mark}` : `${el.openingType} ${el.id}`;
      if (uFactor === undefined) {
        flag([el.id, host.id], pt, `${label} on exterior wall ${host.id} is missing ${ARCH_SHARED_PARAM.thermalTransmittance}`);
        return;
      }
      if (uaPassed) return;
      const maxU =
        el.openingType === "door"
          ? thresholds.doorMaxU
          : el.openingType === "skylight"
            ? thresholds.skylightMaxU
            : thresholds.windowMaxU;
      if (uFactor > maxU + 1e-6) {
        flag([el.id, host.id], pt, `${label} U-factor ${round4(uFactor)} exceeds screening target ${maxU} Btu/(h·ft²·°F) with no recorded ${ENERGY_REMODEL_CALC_ID} pass`);
      }
      return;
    }

    if (el.kind === "slab") {
      const pt = elementPoint(el);
      const edgeR = readNumberValue(elements, el, ENERGY_REMODEL_PARAM.slabEdgeRValue);
      const heated = readBooleanValue(elements, el, ENERGY_REMODEL_PARAM.slabHeated) === true;
      if (edgeR === undefined && uFactor === undefined && rValue === undefined) {
        flag([el.id], pt, `Residential slab ${el.id} is missing ${ENERGY_REMODEL_PARAM.slabEdgeRValue}, ${ARCH_SHARED_PARAM.rValue}, or ${ARCH_SHARED_PARAM.thermalTransmittance}`);
        return;
      }
      if (uaPassed) return;
      if (edgeR !== undefined) {
        const minR = heated ? thresholds.slabHeatedMinR : thresholds.slabEdgeMinR;
        if (edgeR + 1e-6 < minR) {
          flag([el.id], pt, `${heated ? "Heated" : "Unheated"} slab ${el.id} edge R-${edgeR} is below screening target R-${minR} with no recorded ${ENERGY_REMODEL_CALC_ID} pass`);
        }
      } else {
        const effU = uFactor ?? (rValue !== undefined && rValue > 0 ? 1 / rValue : undefined);
        if (effU !== undefined && effU > thresholds.floorMaxU + 1e-6) {
          flag([el.id], pt, `Residential floor slab ${el.id} U-factor ${round4(effU)} exceeds screening target ${thresholds.floorMaxU} Btu/(h·ft²·°F) with no recorded ${ENERGY_REMODEL_CALC_ID} pass`);
        }
      }
      return;
    }

    if ((el.kind as string) === ARCH_ROOF_KIND) {
      const pt = elementPoint(el);
      if (uFactor === undefined && rValue === undefined) {
        flag([el.id], pt, `Residential roof/ceiling ${el.id} is missing ${ARCH_SHARED_PARAM.thermalTransmittance} or ${ARCH_SHARED_PARAM.rValue}`);
        return;
      }
      if (uaPassed) return;
      const effU = uFactor ?? (rValue !== undefined && rValue > 0 ? 1 / rValue : undefined);
      if (effU !== undefined && effU > thresholds.ceilingMaxU + 1e-6) {
        flag([el.id], pt, `Residential roof/ceiling ${el.id} U-factor ${round4(effU)} exceeds screening target ${thresholds.ceilingMaxU} Btu/(h·ft²·°F) with no recorded ${ENERGY_REMODEL_CALC_ID} pass`);
      }
    }
  },
};

export const ENERGY_REMODEL_CALCS = [ENERGY_UA_TRADEOFF_CALC] as const;
