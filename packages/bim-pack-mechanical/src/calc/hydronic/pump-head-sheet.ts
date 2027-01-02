// SPDX-License-Identifier: Apache-2.0
import {
  CALC_OPTION_LENGTH,
  optionPieces,
  readOptionPieces,
  type CalcSheetBuildRequest,
  type CalcSheetCheck,
  type CalcSheetInput,
  type CalcSheetSpec,
  type CalcSheetStep,
  type CalcSheetTemplateRow,
} from "@permitzip/bim-kernel/calc-sheets";
import { unitSystemOf } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import { round } from "@permitzip/bim-calc";
import {
  HYDRONIC_PUMP_HEAD_CALC_ID,
  hydronicPumpHeadInput,
  runHydronicPumpHead,
  type HydronicPumpHeadInput,
  type HydronicPumpHeadRawInput,
} from "./pump-head";

/**
 * `mech.hydronic_pump_head` as a live calculation sheet block (`CALC_SHEET_POINT`).
 *
 * Uses flat block options plus kernel `optionPieces` chunking for `segments_json`
 * (and optional `suction_json`) so arbitrary index-circuit segment lists round-trip
 * cleanly inside `CALC_OPTION_LENGTH`. Validates and solves through the exact same
 * Zod schema and `runHydronicPumpHead` solver as `CALC_POINT` so script runs and
 * live sheet blocks never diverge.
 */

export const HYDRONIC_PUMP_HEAD_SHEET_ID = HYDRONIC_PUMP_HEAD_CALC_ID;

const SCALAR_KEYS = [
  "mark",
  "fluid_type",
  "glycol_pct",
  "temp_f",
  "pipe_material",
  "pump_flow_gpm",
  "static_head_ft",
  "safety_factor_pct",
  "pump_efficiency",
  "motor_efficiency",
  "max_velocity_fps",
  "max_head_loss_ft_per_100ft",
] as const;

const KNOWN = new Set<string>([...SCALAR_KEYS, "segments_json", "suction_json", "useBuiltinFallback"]);

/** Keep block table text ASCII/print-safe and free of `|` column splitters. */
function cleanCell(s: string): string {
  return s
    .replace(/\|/g, "/")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function fmt(v: number, digits = 2): string {
  return round(v, digits).toLocaleString("en-US", { maximumFractionDigits: digits });
}

function typed(key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 3): CalcSheetInput {
  return {
    key,
    label: cleanCell(label),
    unit,
    bind: { from: "typed", value },
    basis: cleanCell(basis),
    maximumFractionDigits,
  };
}

/** Build flat `CalcBlockSpec` options for `mech.hydronic_pump_head`, chunking JSON arrays when longer than `CALC_OPTION_LENGTH`. */
export function hydronicPumpHeadSheetOptions(inputs: HydronicPumpHeadRawInput | HydronicPumpHeadInput): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (inputs.mark !== undefined) out.mark = inputs.mark;
  if (inputs.fluid_type !== undefined) out.fluid_type = inputs.fluid_type;
  if (inputs.glycol_pct !== undefined) out.glycol_pct = inputs.glycol_pct;
  out.temp_f = inputs.temp_f;
  if (inputs.pipe_material !== undefined) out.pipe_material = inputs.pipe_material;
  if (inputs.pump_flow_gpm !== undefined) out.pump_flow_gpm = inputs.pump_flow_gpm;
  if (inputs.static_head_ft !== undefined) out.static_head_ft = inputs.static_head_ft;
  if (inputs.safety_factor_pct !== undefined) out.safety_factor_pct = inputs.safety_factor_pct;
  if (inputs.pump_efficiency !== undefined) out.pump_efficiency = inputs.pump_efficiency;
  if (inputs.motor_efficiency !== undefined) out.motor_efficiency = inputs.motor_efficiency;
  if (inputs.max_velocity_fps !== undefined) out.max_velocity_fps = inputs.max_velocity_fps;
  if (inputs.max_head_loss_ft_per_100ft !== undefined) out.max_head_loss_ft_per_100ft = inputs.max_head_loss_ft_per_100ft;

  const segEncoded = JSON.stringify(inputs.segments);
  if (segEncoded.length <= CALC_OPTION_LENGTH) out.segments_json = segEncoded;
  else Object.assign(out, optionPieces("segments_json_", segEncoded));

  if (inputs.suction !== undefined) {
    const sucEncoded = JSON.stringify(inputs.suction);
    if (sucEncoded.length <= CALC_OPTION_LENGTH) out.suction_json = sucEncoded;
    else Object.assign(out, optionPieces("suction_json_", sucEncoded));
  }
  return out;
}

/** Parse flat sheet options into `hydronicPumpHeadInput`'s raw shape. Refuses unknown or conflicting keys. */
export function hydronicPumpHeadInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((k) => !KNOWN.has(k) && !/^segments_json_\d+$/.test(k) && !/^suction_json_\d+$/.test(k))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The hydronic pump head block doesn't take ${unknown.join(", ")}: pass temp_f, fluid/pump options, segments_json (or segments_json_0, ...), and optional suction_json.`,
    };
  }

  const segPieces = readOptionPieces(opts, "segments_json_");
  if (segPieces !== null && typeof segPieces === "object" && "refused" in segPieces) return segPieces;
  if (segPieces !== null && opts.segments_json !== undefined) {
    return { refused: "Provide either segments_json or its numbered pieces, not both." };
  }
  const rawSegments = segPieces ?? (typeof opts.segments_json === "string" ? opts.segments_json : null);
  if (rawSegments === null) {
    return { refused: "The hydronic pump head block requires segments_json (or segments_json_0, ...)." };
  }
  let segments: unknown;
  try {
    segments = JSON.parse(rawSegments);
  } catch {
    return { refused: "The hydronic pump head block's segments_json is not valid JSON." };
  }

  const inputs: Record<string, unknown> = { segments };
  for (const key of SCALAR_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }

  const sucPieces = readOptionPieces(opts, "suction_json_");
  if (sucPieces !== null && typeof sucPieces === "object" && "refused" in sucPieces) return sucPieces;
  if (sucPieces !== null && opts.suction_json !== undefined) {
    return { refused: "Provide either suction_json or its numbered pieces, not both." };
  }
  const rawSuction = sucPieces ?? (typeof opts.suction_json === "string" ? opts.suction_json : null);
  if (rawSuction !== null) {
    try {
      inputs.suction = JSON.parse(rawSuction);
    } catch {
      return { refused: "The hydronic pump head block's suction_json is not valid JSON." };
    }
  }

  return { inputs };
}

export function hydronicPumpHeadSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  return buildPumpSheet(request, false);
}

function buildPumpSheet(request: CalcSheetBuildRequest, metric: boolean): CalcSheetSpec | { readonly refused: string } {
  const read = hydronicPumpHeadInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = hydronicPumpHeadInput.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The hydronic pump head block's options aren't valid: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }

  const d = runHydronicPumpHead(parsed.data).detail;
  // The solver and saved options stay in US units. Express the live calculation
  // in the model's units, keeping full precision until each cell is printed.
  const head = (ft: number) => metric ? convert(ft, "ft", "m") : ft;
  const flow = (gpm: number) => metric ? convert(gpm, "gpm", "L/s") : gpm;
  const speed = (fps: number) => metric ? convert(fps, "ft/s", "m/s") : fps;
  const lengthUnit = metric ? "m" : "ft";
  const headUnit = metric ? "m" : "ft_wc";
  const powerUnit = metric ? "kW" : "hp";
  const motor = metric
    ? `${d.recommendedMotorHp === null ? ">" : ""}${fmt(convert(d.recommendedMotorHp ?? 500, "hp", "kW"), 3)} kW`
    : d.recommendedMotorHp !== null ? `${d.recommendedMotorHp} HP` : ">500 HP";
  const temperature = metric ? convert(d.fluid.tempF, "degF", "degC") : d.fluid.tempF;
  const fluid = d.fluid.fluidType === "water" ? "Water" : `${d.fluid.glycolPct}% ${d.fluid.fluidType === "propylene_glycol" ? "PG" : "EG"}`;
  const fluidLabel = `${fluid} at ${metric ? fmt(temperature, 1) : temperature} ${metric ? "C" : "F"}`;
  const density = metric ? `${fmt(convert(d.fluid.densityLbFt3, "lb/ft3", "kg/m3"))} kg/m3` : `${fmt(d.fluid.densityLbFt3)} lb/ft3`;
  const cp = metric ? `${fmt(convert(d.fluid.specificHeatBtuLbF, "Btu/lb.degF", "kJ/kg.K"), 3)} kJ/kg.K` : fmt(d.fluid.specificHeatBtuLbF, 3);

  const inputs: CalcSheetInput[] = [
    typed(metric ? "temp_c" : "temp_f", `Fluid (${fluidLabel})`, metric ? "degC" : "degF", temperature, `rho=${density}, SG=${fmt(d.fluid.specificGravity, 4)}, mu=${fmt(d.fluid.dynamicViscosityCp, 2)} cP, cp=${cp}`, 1),
    typed("fluid_sg", "Specific gravity SG", "1", d.fluid.specificGravity, "ASHRAE Fundamentals Ch. 31 / NIST", 4),
    typed("pump_flow", "Pump design flow Q", metric ? "L/s" : "gpm", flow(d.pumpFlowGpm), d.pumpFlowSource === "given" ? "Specified pump flow" : "Max segment flow along index circuit", 2),
    typed("pipe_head", "Straight pipe friction loss", headUnit, head(d.totalPipeHeadFt), `Darcy-Weisbach / Colebrook-White across ${d.segments.length} seg(s)`, 2),
    typed("fitting_head", "Fitting minor loss", headUnit, head(d.totalFittingHeadFt), "Crane TP-410 K * V^2/(2g)", 2),
    typed("equip_head", "Equipment head loss", headUnit, head(d.totalEquipmentHeadFt), "Sum of coil, chiller/boiler & valve drops", 2),
    typed("static_head", "Open-loop static head", headUnit, head(d.staticHeadFt), d.staticHeadFt > 0 ? "Open circuit static lift" : `Closed loop (0 ${lengthUnit})`, 2),
    typed("sf_mult", "Safety factor multiplier", "1", 1 + d.safetyFactorPct / 100, d.safetyFactorPct > 0 ? `+${fmt(d.safetyFactorPct, 1)}% explicit safety factor` : "0% (none applied)", 3),
    typed("eta_pump", "Pump efficiency", "1", d.pumpEfficiency, d.pumpEfficiencySource === "given" ? "Hydraulic efficiency" : "Assumed, none given", 3),
    typed("eta_motor", "Motor efficiency", "1", d.motorEfficiency, d.motorEfficiencySource === "given" ? "NEMA motor efficiency" : "Assumed, none given", 3),
    typed("max_vel_util", `Peak velocity utilization (${d.maxVelocitySegmentId})`, "%", d.maxVelocityUtilPct, `Peak V = ${fmt(speed(d.maxVelocityFps), 2)} ${lengthUnit}/s`, 1),
    typed("max_fric_util", `Peak friction utilization (${d.maxFrictionSegmentId})`, "%", d.maxFrictionUtilPct, `Peak S = ${fmt(d.maxFrictionFtPer100Ft, 2)} ${lengthUnit}/100 ${lengthUnit}`, 1),
    ...(d.npsh
      ? [
          typed(
            "npsha",
            "Available NPSH (NPSHa)",
            headUnit,
            head(d.npsh.npshaFt),
            `Elev ${metric ? fmt(head(d.npsh.elevationFt)) : d.npsh.elevationFt} ${lengthUnit} (Hatm=${fmt(head(d.npsh.atmosphericHeadFt))} ${lengthUnit}), Hs=${fmt(head(d.npsh.staticHeadFt))}, hf=${fmt(head(d.npsh.frictionLossFt))}, Hv=${fmt(head(d.npsh.vaporHeadFt))} ${lengthUnit}`,
            2,
          ),
          ...(d.npsh.requiredNpshWithMarginFt !== null
            ? [
                typed(
                  "npsh_req",
                  "Required NPSH + safety margin",
                  headUnit,
                  head(d.npsh.requiredNpshWithMarginFt),
                  `NPSHr ${fmt(head(d.npsh.npshrFt as number))} ${lengthUnit} + ${fmt(head(d.npsh.safetyMarginFt))} ${lengthUnit} margin`,
                  2,
                ),
              ]
            : []),
        ]
      : []),
  ];

  // Same 3960 and 0.7457 as the solver, expressed for L/s, metres and kW.
  // Head gradient is a ratio: ft/100 ft and m/100 m have identical values.
  const hydraulicPower = metric
    ? `{pump_flow} * {tdh_design} * {fluid_sg} * ${0.7457 / (3960 * flow(1) * head(1))}`
    : "{pump_flow} * {tdh_design} * {fluid_sg} / 3960";
  const steps: CalcSheetStep[] = [
    { key: "tdh_calc", label: "Calculated TDH", formula: "{pipe_head} + {fitting_head} + {equip_head} + {static_head}", unit: headUnit },
    { key: "tdh_design", label: "Design pump TDH", formula: "{tdh_calc} * {sf_mult}", unit: headUnit },
    { key: "whp", label: metric ? "Hydraulic power" : "Hydraulic horsepower (WHP)", formula: hydraulicPower, unit: powerUnit },
    { key: "bhp", label: metric ? "Shaft power" : "Brake horsepower (BHP)", formula: "{whp} / {eta_pump}", unit: powerUnit },
    { key: "motor_kw", label: "Motor input power", formula: metric ? "{bhp} / {eta_motor}" : "{bhp} * 0.7457 / {eta_motor}", unit: "kW" },
    ...(d.npsh && d.npsh.requiredNpshWithMarginFt !== null
      ? [{ key: "npsh_shortfall", label: "NPSH shortfall (<= 0 OK)", formula: "{npsh_req} - {npsha}", unit: headUnit }]
      : []),
  ];

  const checks: CalcSheetCheck[] = [
    {
      key: "velocity_check",
      label: "Pipe velocity criterion",
      value: "max_vel_util",
      limit: { quantity: "ratio", discipline: "mechanical" },
      maxOverride: { value: 100, unit: "%", label: "100% of ASHRAE velocity limit" },
    },
    {
      key: "friction_check",
      label: "Pipe friction gradient criterion",
      value: "max_fric_util",
      limit: { quantity: "ratio", discipline: "mechanical" },
      maxOverride: { value: 100, unit: "%", label: "100% of ASHRAE friction limit" },
    },
    ...(d.npsh && d.npsh.requiredNpshWithMarginFt !== null
      ? [
          {
            key: "npsh_check",
            label: "Cavitation / NPSHa criterion",
            value: "npsh_shortfall",
            limit: { quantity: "pressure", discipline: "mechanical" },
            maxOverride: { value: 0, unit: headUnit, label: `0 ${lengthUnit} shortfall (NPSHa >= NPSHr + margin)` },
          },
        ]
      : []),
  ];

  // Report the actual table bore in mm. A nominal pipe mark is not a measured diameter.
  const segmentRows = d.segments.map((s) => [
    cleanCell(s.id),
    fmt(flow(s.flowGpm), metric ? 2 : 1),
    cleanCell(`${metric ? fmt(convert(s.insideDiameterIn, "in", "mm"), 1) : `${s.nominalSizeIn}"`} ${s.pipeMaterialShort}`),
    fmt(speed(s.velocityFps), 2),
    fmt(s.frictionFtPer100Ft, 2),
    fmt(head(s.fittingHeadLossFt), 2),
    fmt(head(s.equipmentHeadLossFt), 2),
    fmt(head(s.totalHeadLossFt), 2),
    s.segmentPass ? "PASS" : "FAIL",
  ]);

  const sections: NonNullable<CalcSheetSpec["sections"]>[number][] = [
    {
      title: "Index-Circuit Segment Schedule",
      headers: metric
        ? ["Seg", "L/s", "ID mm / Mat", "V (m/s)", "hf/100", "Fit (m)", "Eqp (m)", "Head (m)", "Status"]
        : ["Seg", "GPM", "Size / Mat", "V (fps)", "hf/100", "Fit (ft)", "Eqp (ft)", "Head (ft)", "Status"],
      rows: [
        ...segmentRows,
        [
          "TOTAL",
          fmt(flow(d.pumpFlowGpm), metric ? 2 : 1),
          d.recommendedMotorHp !== null ? `NEMA ${motor}` : motor,
          fmt(speed(d.maxVelocityFps), 2),
          fmt(d.maxFrictionFtPer100Ft, 2),
          fmt(head(d.totalFittingHeadFt), 2),
          fmt(head(d.totalEquipmentHeadFt), 2),
          fmt(head(d.tdhDesignFt), 2),
          d.status,
        ],
      ],
    },
  ];

  return {
    template: HYDRONIC_PUMP_HEAD_SHEET_ID,
    title: cleanCell(`Hydronic Pump Head & Pipe Sizing${d.mark ? ` - ${d.mark}` : ""}`),
    inputs,
    lookups: [],
    steps,
    checks,
    sections,
    citations: [
      { section: "ASHRAE Handbook—Fundamentals Ch. 22 & Ch. 31", note: "Darcy-Weisbach pipe sizing, velocity/friction limits, and water/glycol properties" },
      { section: "Crane Technical Paper No. 410", note: "Colebrook-White friction factor, ASME/ASTM pipe IDs, and fitting K = (L/D)_eq * f_T" },
      { section: "ASHRAE HVAC Systems & Equipment Ch. 13 & Ch. 44 / NEMA MG 1", note: `TDH, ${metric ? "power in kW" : "WHP/BHP/kW"}, NPSHa, next NEMA motor ${motor}` },
    ],
    result: { key: "tdh_design", label: `Design pump TDH (${lengthUnit})` },
  };
}

export const HYDRONIC_PUMP_HEAD_SHEET: CalcSheetTemplateRow = {
  id: HYDRONIC_PUMP_HEAD_SHEET_ID,
  label: "Hydronic pump head & pipe sizing (ASHRAE / Crane TP-410)",
  discipline: "mechanical",
  build: (model, request) => buildPumpSheet(request, unitSystemOf(model) === "metric"),
  // Options and the model's display units are the only inputs. No element edit affects the result.
  additionalReads: () => () => false,
};
