// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { CalcRangeError, givenCite, notChecked, roundTo, sourced, type CalcCitation, type CalcIssueRow, type CalcStepRow, type CalcValueRow } from "./calc-inputs";
import { DIAPHRAGM_COLLECTOR_CALC_ID, DIAPHRAGM_COLLECTOR_CALC_VERSION } from "./diaphragm-collector-id";
import { DIAPHRAGM_COLLECTOR_REFERENCES } from "./diaphragm-collector-references";

/**
 * `struct.asce7_diaphragm_collector`: ASCE/SEI 7-22 §12.10.1 & §12.10.2
 * diaphragm collector (drag strut) axial force diagram, overstrength collector
 * demands (§12.10.2.1, E_m = Omega_0 * Q_E), resisting-segment drag transfer,
 * and optional simple-span diaphragm chord tension/compression forces (#76 / #2318).
 *
 * Every lateral load, code coefficient (Omega_0 from Table 12.2-1) and member
 * capacity enters with its explicit `{ value, source }`: none are built in or
 * defaulted. Omitted `omega0` or capacities return `null` with an explicit
 * "Not checked" warning, never a silent zero or pass.
 */

export { DIAPHRAGM_COLLECTOR_CALC_ID, DIAPHRAGM_COLLECTOR_CALC_VERSION } from "./diaphragm-collector-id";

const asce = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "ASCE/SEI 7",
  edition: "7-22",
  clause,
  detail,
  text: `ASCE 7-22 ${clause}: ${detail}`,
});

const method = (clause: string, detail: string): CalcCitation => ({
  source: "method",
  code: "SEAOC collector axial diagram statics",
  edition: null,
  clause,
  detail,
  text: `SEAOC collector axial diagram statics (${clause}): ${detail}`,
});

/** ASCE 7-22 sections cited by this calc, in one table. */
export const ASCE7_22_COLLECTOR_REF = {
  /** Diaphragm chord tension and compression forces. */
  chords: "§12.10.1",
  /** Collector elements transferring diaphragm shear to vertical lateral-force-resisting elements. */
  collectors: "§12.10.2",
  /** Collector elements requiring overstrength seismic load combinations (E_m = Omega_0 * Q_E, SDC C-F). */
  overstrength: "§12.10.2.1",
  /** System overstrength factor Omega_0 source table (caller-supplied). */
  omega0Table: "Table 12.2-1",
} as const;

export const COLLECTOR_UNIT_SHEAR_CITE = method("uniform diaphragm shear", "v_d = V_line / L_line delivered uniformly along the collector/wall line");
export const COLLECTOR_WALL_SHEAR_CITE = method("resisting-segment distribution", "v_w = V_line / sum(L_i) equal-unit-shear distribution across vertical resisting segments");
export const COLLECTOR_DIAGRAM_CITE = asce(ASCE7_22_COLLECTOR_REF.collectors, "piecewise-linear collector axial force F(x) integrating +v_d across drag zones and +(v_d - v_w) across resisting segments, with F(0) = F(L_line) = 0");
export const COLLECTOR_OVERSTRENGTH_CITE = asce(ASCE7_22_COLLECTOR_REF.overstrength, "collector elements and connections designed for seismic load effects including overstrength factor Omega_0 (E_m = Omega_0 * Q_E) for SDC C-F");
export const COLLECTOR_CAPACITY_CITE = method("axial utilization", "D/C = F_c,gov / C_avail against caller-supplied collector axial capacity");
export const DIAPHRAGM_CHORD_MOMENT_CITE = asce(ASCE7_22_COLLECTOR_REF.chords, "uniform load, simple span M_u = V_line * L / 4 or cantilever M_u = V_line * L / 2. Chord force T_c = C_c = M_u / d");
export const DIAPHRAGM_CHORD_CAPACITY_CITE = method("chord utilization", "D/C = T_c / C_chord against caller-supplied chord axial capacity");

export const DIAPHRAGM_COLLECTOR_INPUTS_NOTE =
  "Inputs taken as given: diaphragm_reaction_kip (V_line), seismic design category, sourced governing Fpx collector force including applicable amplification and transfer (not raw floor force), overstrength factor omega0 (ASCE 7-22 Table 12.2-1) and any collector or chord capacities come from the project's lateral analysis, code tables or member checks with their sources; none are built in. Verify that demands and capacities share the same load basis (ASD or LRFD) and compare with a hand calculation (the calc's reference cases show four).";

export const DIAPHRAGM_COLLECTOR_SCOPE_NOTE =
  "Chord uses one uniformly loaded span: supply its end reaction for a simple span, or the entire reaction for a cantilever. Do not use a combined interior support reaction. Uniform diaphragm unit shear v_d = V_line / L_line along the line and equal-unit-shear distribution v_w = V_line / sum(L_i) across resisting segments (reversible tension/compression +/- F(x)). Outside this check: relative-rigidity (stiffness) wall distribution, rigid-diaphragm torsion, diaphragm openings/re-entrant corners, §12.10.3 alternative diaphragm design forces, §12.10.2.1 exceptions (e.g., light-frame buildings), collector splice/connection detailing, and buckling length effects.";

export const diaphragmCollectorSegmentSchema = z
  .object({
    /** Vertical lateral-force-resisting segment identifier (e.g. "SW-1", "BF-A"). Must be unique. */
    id: z.string().trim().min(1).max(80),
    /** Start coordinate of the resisting segment along the collector line, ft (0 <= start_ft < end_ft <= line_length_ft). */
    start_ft: z.number().finite().min(0).max(10000),
    /** End coordinate of the resisting segment along the collector line, ft (0 <= start_ft < end_ft <= line_length_ft). */
    end_ft: z.number().finite().positive().max(10000),
  })
  .strict();

export const diaphragmCollectorInputSchema = z
  .object({
    /** Total diaphragm depth along the collector/wall line L_line, ft. */
    line_length_ft: z.number().finite().positive().max(10000),
    /** Total diaphragm lateral force V_line delivered to this wall/frame line along its length, kip (e.g. from struct.diaphragm_shear or struct.asce7_seismic_vertical_distribution F_px). */
    diaphragm_reaction_kip: sourced(z.number().finite().positive().max(1e8)),
    /** Ordered list of 1..100 vertical lateral-force-resisting segments (shear walls or braced frames) along the collector line. */
    segments: z.array(diaphragmCollectorSegmentSchema).min(1).max(100),
    /** Optional system overstrength factor Omega_0 (ASCE 7-22 Table 12.2-1, >= 1.0) for seismic §12.10.2.1 collector overstrength demands. Omit to leave overstrength unchecked. */
    sdc: z.enum(["A", "B", "C", "D", "E", "F"]).optional(),
    /** Maximum collector axial demand from the applicable Fpx cases including
     * transfer, amplification and load factors. This is not a raw floor force. */
    fpx_collector_kip: sourced(z.number().finite().nonnegative().max(1e8)).optional(),
    chord_support: z.enum(["simple_span", "cantilever"]).optional(),
    omega0: sourced(z.number().finite().min(1.0).max(10)).optional(),
    /** Lateral load case: "seismic" (default; §12.10.2.1 overstrength applies to SDC C-F when omega0 is given) or "wind" (no seismic overstrength). */
    load_case: z.enum(["seismic", "wind"]).default("seismic"),
    /** Optional collector axial tension/compression capacity C_avail (matching the load basis), kip. Omit to leave collector utilization unchecked. */
    collector_capacity_kip: sourced(z.number().finite().positive().max(1e8)).optional(),
    /** Diaphragm span perpendicular to the collector line, ft. See chord_support for the reaction basis. */
    chord_span_ft: z.number().finite().positive().max(10000).optional(),
    /** Optional diaphragm depth d used for chord force T_c = C_c = M_u/d, ft. Defaults to line_length_ft when chord_span_ft is given and diaphragm_depth_ft is omitted. */
    diaphragm_depth_ft: z.number().finite().positive().max(10000).optional(),
    /** Optional diaphragm chord axial capacity (matching the load basis), kip. Requires chord_span_ft. */
    chord_capacity_kip: sourced(z.number().finite().positive().max(1e8)).optional(),
    /** Optional label recording whether demands and capacities are on an ASD or LRFD basis (informational; no load-factor conversion is applied). */
    load_basis: z.enum(["ASD", "LRFD"]).optional(),
  })
  .strict()
  .superRefine((i, ctx) => {
    const seenIds = new Set<string>();
    const indexed = i.segments.map((seg, idx) => ({ seg, idx }));

    for (const { seg, idx } of indexed) {
      const norm = seg.id.toLowerCase();
      if (seenIds.has(norm)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["segments", idx, "id"],
          message: `Duplicate segment id "${seg.id}". Each resisting segment must have a distinct id.`,
        });
      }
      seenIds.add(norm);

      if (seg.start_ft >= seg.end_ft) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["segments", idx, "end_ft"],
          message: `Segment "${seg.id}" must satisfy start_ft (${seg.start_ft}) < end_ft (${seg.end_ft}).`,
        });
      }
      if (seg.end_ft > i.line_length_ft + 1e-9) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["segments", idx, "end_ft"],
          message: `Segment "${seg.id}" end_ft (${seg.end_ft} ft) exceeds line_length_ft (${i.line_length_ft} ft).`,
        });
      }
    }

    // Validate non-overlapping segments in coordinate order.
    const sorted = [...indexed].sort((a, b) => a.seg.start_ft - b.seg.start_ft || a.seg.end_ft - b.seg.end_ft);
    for (let k = 1; k < sorted.length; k++) {
      const prev = sorted[k - 1];
      const curr = sorted[k];
      if (!prev || !curr) continue;
      if (curr.seg.start_ft < prev.seg.end_ft - 1e-9) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["segments", curr.idx, "start_ft"],
          message: `Segment "${curr.seg.id}" [${curr.seg.start_ft}, ${curr.seg.end_ft}] ft overlaps segment "${prev.seg.id}" [${prev.seg.start_ft}, ${prev.seg.end_ft}] ft.`,
        });
      }
    }

    if (i.load_case === "wind" && (i.fpx_collector_kip || i.sdc)) {
      ctx.addIssue({ code: "custom", path: ["load_case"], message: "SDC and Fpx apply only to seismic loading." });
    }
    if (i.chord_support && !i.chord_span_ft) {
      ctx.addIssue({ code: "custom", path: ["chord_support"], message: "chord_support requires chord_span_ft." });
    }
    if (i.load_case === "wind" && i.omega0 !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["omega0"],
        message: "omega0 (ASCE 7-22 §12.10.2.1 seismic overstrength factor) applies to seismic load cases, not wind. Omit omega0 for wind or set load_case to 'seismic'.",
      });
    }

    if (i.chord_span_ft === undefined) {
      if (i.diaphragm_depth_ft !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["diaphragm_depth_ft"],
          message: "diaphragm_depth_ft requires chord_span_ft to evaluate diaphragm chord forces.",
        });
      }
      if (i.chord_capacity_kip !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["chord_capacity_kip"],
          message: "chord_capacity_kip requires chord_span_ft to evaluate diaphragm chord utilization.",
        });
      }
    }
  });

export type DiaphragmCollectorSegmentInput = z.input<typeof diaphragmCollectorSegmentSchema>;
export type DiaphragmCollectorInput = z.input<typeof diaphragmCollectorInputSchema>;
export type DiaphragmCollectorParsed = z.output<typeof diaphragmCollectorInputSchema>;

export interface CollectorDiagramStation {
  readonly index: number;
  readonly xFt: number;
  readonly label: string;
  /** Signed axial force F(x) under +x lateral loading (reverses sign under -x loading), kip. */
  readonly axialForceKip: number;
  /** Reversible magnitude |F(x)|, kip. */
  readonly absAxialForceKip: number;
  /** Reversible magnitude with seismic overstrength Omega_0 * |F(x)| when omega0 applies, else null. */
  readonly absAxialForceOmega0Kip: number | null;
}

export interface CollectorSegmentResult {
  readonly index: number;
  readonly id: string;
  readonly startFt: number;
  readonly endFt: number;
  readonly lengthFt: number;
  readonly unitShearKlf: number;
  readonly reactionKip: number;
  /** Signed axial collector force at the segment's start face (leading edge under +x), kip. */
  readonly startForceKip: number;
  /** Signed axial collector force at the segment's end face (trailing edge under +x), kip. */
  readonly endForceKip: number;
  /** Peak collector drag force delivered to either face of this segment (reversible +/-), kip. */
  readonly peakDragForceKip: number;
  /** Peak overstrength collector drag force at either face of this segment, kip (null if omega0 omitted). */
  readonly peakDragForceOmega0Kip: number | null;
}

export interface DiaphragmCollectorResult {
  readonly lineLengthFt: number;
  readonly diaphragmReactionKip: number;
  readonly loadCase: "seismic" | "wind";
  readonly diaphragmUnitShearKlf: number;
  readonly totalResistingLengthFt: number;
  readonly wallUnitShearKlf: number;
  readonly netWallSlopeKlf: number;
  readonly sumSegmentReactionsKip: number;
  readonly equilibriumResidualKip: number;
  readonly stations: readonly CollectorDiagramStation[];
  readonly segments: readonly CollectorSegmentResult[];
  readonly peakCollectorForceKip: number;
  readonly peakCollectorStationFt: number;
  readonly omega0Applied: boolean;
  readonly omega0Value: number | null;
  readonly peakCollectorOmega0Kip: number | null;
  readonly governingCollectorForceKip: number;
  readonly governingBasis: "overstrength_omega0" | "base" | "fpx";
  readonly missingCriteria: readonly string[];
  readonly collectorCapacityKip: number | null;
  readonly collectorUtilization: number | null;
  readonly collectorPasses: boolean | null;
  readonly chordChecked: boolean;
  readonly chordSpanFt: number | null;
  readonly diaphragmDepthFt: number | null;
  readonly diaphragmDepthExplicit: boolean;
  readonly equivalentUniformLoadKlf: number | null;
  readonly chordMomentKipFt: number | null;
  readonly chordForceKip: number | null;
  readonly chordCapacityKip: number | null;
  readonly chordUtilization: number | null;
  readonly chordPasses: boolean | null;
}

const cleanZero = (v: number): number => (Math.abs(v) < 1e-12 ? 0 : v);

/** Pure arithmetic for ASCE 7-22 §12.10.1 & §12.10.2 diaphragm collector axial diagram and optional chord forces (US units: ft, kip, klf, kip.ft). */
export function diaphragmCollector(i: DiaphragmCollectorParsed): DiaphragmCollectorResult {
  const L = i.line_length_ft;
  const V = i.diaphragm_reaction_kip.value;
  const sortedSegs = [...i.segments].sort((a, b) => a.start_ft - b.start_ft || a.end_ft - b.end_ft);

  const vd = V / L;
  const Lw = sortedSegs.reduce((acc, s) => acc + (s.end_ft - s.start_ft), 0);
  if (!Number.isFinite(vd) || vd <= 0 || !Number.isFinite(Lw) || Lw <= 0) throw new CalcRangeError();

  const vw = V / Lw;
  const netWallSlopeKlf = vd - vw;
  if (!Number.isFinite(vw) || vw <= 0 || !Number.isFinite(netWallSlopeKlf)) throw new CalcRangeError();

  const omega0Applied = i.load_case === "seismic" && i.omega0 !== undefined;
  const omega0Value = omega0Applied && i.omega0 !== undefined ? i.omega0.value : null;

  const firstSeg = sortedSegs[0];
  if (!firstSeg) throw new CalcRangeError();
  const rawStations: { readonly xFt: number; readonly label: string; readonly axialForceKip: number }[] = [
    { xFt: 0, label: firstSeg.start_ft === 0 ? `Line start / ${firstSeg.id} start` : "Line start", axialForceKip: 0 },
  ];

  const segments: CollectorSegmentResult[] = [];
  let x = 0;
  let force = 0;
  let sumSegmentReactionsKip = 0;

  for (let idx = 0; idx < sortedSegs.length; idx++) {
    const seg = sortedSegs[idx];
    if (!seg) throw new CalcRangeError();
    if (seg.start_ft > x) {
      force += vd * (seg.start_ft - x);
      rawStations.push({ xFt: seg.start_ft, label: `${seg.id} start`, axialForceKip: cleanZero(force) });
      x = seg.start_ft;
    }

    const segLen = seg.end_ft - seg.start_ft;
    const startForceKip = cleanZero(force);
    force += netWallSlopeKlf * segLen;
    const endForceKip = cleanZero(force);
    const reactionKip = vw * segLen;
    sumSegmentReactionsKip += reactionKip;

    const nextSeg = sortedSegs[idx + 1];
    const atLineEnd = Math.abs(seg.end_ft - L) <= 1e-9;
    const touchesNext = nextSeg !== undefined && Math.abs(nextSeg.start_ft - seg.end_ft) <= 1e-9;
    const endLabel = atLineEnd
      ? `${seg.id} end / Line end`
      : touchesNext
        ? `${seg.id} end / ${nextSeg.id} start`
        : `${seg.id} end`;
    rawStations.push({ xFt: seg.end_ft, label: endLabel, axialForceKip: endForceKip });
    x = seg.end_ft;

    const peakDragForceKip = Math.max(Math.abs(startForceKip), Math.abs(endForceKip));
    const peakDragForceOmega0Kip = omega0Value !== null ? peakDragForceKip * omega0Value : null;

    segments.push({
      index: idx + 1,
      id: seg.id,
      startFt: seg.start_ft,
      endFt: seg.end_ft,
      lengthFt: segLen,
      unitShearKlf: vw,
      reactionKip,
      startForceKip,
      endForceKip,
      peakDragForceKip,
      peakDragForceOmega0Kip,
    });
  }

  if (x < L - 1e-9) {
    force += vd * (L - x);
    rawStations.push({ xFt: L, label: "Line end", axialForceKip: cleanZero(force) });
  }

  const equilibriumResidualKip = cleanZero(force);
  if (!Number.isFinite(equilibriumResidualKip) || Math.abs(equilibriumResidualKip) > Math.max(1e-9, V * 1e-12)) {
    throw new CalcRangeError();
  }

  const stations: CollectorDiagramStation[] = rawStations.map((st, idx) => {
    const absAxialForceKip = Math.abs(st.axialForceKip);
    return {
      index: idx + 1,
      xFt: st.xFt,
      label: st.label,
      axialForceKip: st.axialForceKip,
      absAxialForceKip,
      absAxialForceOmega0Kip: omega0Value !== null ? absAxialForceKip * omega0Value : null,
    };
  });

  let peakCollectorForceKip = 0;
  let peakCollectorStationFt = 0;
  for (const st of stations) {
    if (st.absAxialForceKip > peakCollectorForceKip + 1e-12) {
      peakCollectorForceKip = st.absAxialForceKip;
      peakCollectorStationFt = st.xFt;
    }
  }

  const peakCollectorOmega0Kip = omega0Value !== null ? peakCollectorForceKip * omega0Value : null;
  // Compare the *collector* effects at the same level and basis. Multiplying
  // an already factored Fpx envelope by omega0 again would double count it.
  const lineDemand = peakCollectorOmega0Kip ?? peakCollectorForceKip;
  const fpxDemand = i.fpx_collector_kip?.value ?? 0;
  const governingCollectorForceKip = Math.max(lineDemand, fpxDemand);
  const governingBasis = fpxDemand > lineDemand ? "fpx" : omega0Applied ? "overstrength_omega0" : "base";
  const missingCriteria: string[] = [];
  if (!i.load_basis) missingCriteria.push("load_basis");
  if (i.load_case === "seismic") {
    if (!i.sdc) missingCriteria.push("sdc");
    if (i.sdc !== "A" && i.sdc !== "B") {
      if (!i.omega0) missingCriteria.push("omega0");
      if (!i.fpx_collector_kip) missingCriteria.push("fpx_collector_kip");
    }
  }

  const collectorCapacityKip = i.collector_capacity_kip?.value ?? null;
  const collectorUtilization = collectorCapacityKip !== null && missingCriteria.length === 0 ? governingCollectorForceKip / collectorCapacityKip : null;
  const collectorPasses = collectorUtilization !== null ? collectorUtilization <= 1.0 + 1e-9 : null;

  // Optional simple-span diaphragm bending moment and chord force.
  const chordChecked = i.chord_span_ft !== undefined;
  const chordSpanFt = i.chord_span_ft ?? null;
  const diaphragmDepthExplicit = i.diaphragm_depth_ft !== undefined;
  const diaphragmDepthFt = chordChecked ? (i.diaphragm_depth_ft ?? L) : null;
  const cantilever = i.chord_support === "cantilever";
  const equivalentUniformLoadKlf = chordSpanFt !== null ? ((cantilever ? 1 : 2) * V) / chordSpanFt : null;
  const chordMomentKipFt = equivalentUniformLoadKlf !== null && chordSpanFt !== null ? (equivalentUniformLoadKlf * chordSpanFt * chordSpanFt) / (cantilever ? 2 : 8) : null;
  const chordForceKip = chordMomentKipFt !== null && diaphragmDepthFt !== null ? chordMomentKipFt / diaphragmDepthFt : null;
  const chordCapacityKip = i.chord_capacity_kip?.value ?? null;
  const chordUtilization = chordForceKip !== null && chordCapacityKip !== null && i.load_basis ? chordForceKip / chordCapacityKip : null;
  const chordPasses = chordUtilization !== null ? chordUtilization <= 1.0 + 1e-9 : null;

  const mustBeFiniteNonNegative = [
    sumSegmentReactionsKip,
    peakCollectorForceKip,
    governingCollectorForceKip,
    ...(peakCollectorOmega0Kip !== null ? [peakCollectorOmega0Kip] : []),
    ...(collectorUtilization !== null ? [collectorUtilization] : []),
    ...(equivalentUniformLoadKlf !== null ? [equivalentUniformLoadKlf] : []),
    ...(chordMomentKipFt !== null ? [chordMomentKipFt] : []),
    ...(chordForceKip !== null ? [chordForceKip] : []),
    ...(chordUtilization !== null ? [chordUtilization] : []),
  ];
  if (!mustBeFiniteNonNegative.every((n) => Number.isFinite(n) && n >= 0)) throw new CalcRangeError();

  return {
    lineLengthFt: L,
    diaphragmReactionKip: V,
    loadCase: i.load_case,
    diaphragmUnitShearKlf: vd,
    totalResistingLengthFt: Lw,
    wallUnitShearKlf: vw,
    netWallSlopeKlf,
    sumSegmentReactionsKip,
    equilibriumResidualKip,
    stations,
    segments,
    peakCollectorForceKip,
    peakCollectorStationFt,
    omega0Applied,
    omega0Value,
    peakCollectorOmega0Kip,
    governingCollectorForceKip,
    governingBasis,
    missingCriteria,
    collectorCapacityKip,
    collectorUtilization,
    collectorPasses,
    chordChecked,
    chordSpanFt,
    diaphragmDepthFt,
    diaphragmDepthExplicit,
    equivalentUniformLoadKlf,
    chordMomentKipFt,
    chordForceKip,
    chordCapacityKip,
    chordUtilization,
    chordPasses,
  };
}

type Output = CalcOutput<DiaphragmCollectorResult>;

export function runDiaphragmCollector(i: DiaphragmCollectorParsed): Output {
  const r = diaphragmCollector(i);
  const givenV = givenCite("V_line", i.diaphragm_reaction_kip, "design_criteria");
  const givenOmega0 = i.omega0 ? givenCite("Omega_0", i.omega0, "code") : null;
  const givenCollectorCap = i.collector_capacity_kip ? givenCite("C_avail", i.collector_capacity_kip, "design_criteria") : null;
  const givenChordCap = i.chord_capacity_kip ? givenCite("C_chord", i.chord_capacity_kip, "design_criteria") : null;

  const fpxCite = i.fpx_collector_kip ? givenCite("Fpx collector envelope", i.fpx_collector_kip, "design_criteria") : null;
  const values: CalcValueRow[] = [
    { key: "fpx_collector_kip", label: "Collector axial force from Fpx cases", value: i.fpx_collector_kip?.value ?? null, unit: i.fpx_collector_kip ? "kip" : null, cite: [COLLECTOR_OVERSTRENGTH_CITE, ...(fpxCite ? [fpxCite] : [])] },
    { key: "v_d_klf", label: "Diaphragm unit shear along line v_d = V_line / L_line", value: roundTo(r.diaphragmUnitShearKlf, 4), unit: "klf", cite: [COLLECTOR_UNIT_SHEAR_CITE, givenV] },
    { key: "resisting_length_ft", label: "Total resisting segment length L_w", value: roundTo(r.totalResistingLengthFt, 3), unit: "ft", cite: [COLLECTOR_WALL_SHEAR_CITE] },
    { key: "v_w_klf", label: "Resisting segment unit shear v_w = V_line / L_w", value: roundTo(r.wallUnitShearKlf, 4), unit: "klf", cite: [COLLECTOR_WALL_SHEAR_CITE, givenV] },
    { key: "sum_segment_reactions_kip", label: "Sum of resisting segment reactions sum(R_i)", value: roundTo(r.sumSegmentReactionsKip, 3), unit: "kip", cite: [COLLECTOR_WALL_SHEAR_CITE, givenV] },
    { key: "peak_collector_force_kip", label: "Peak base collector axial force |F_c|_max (+/-)", value: roundTo(r.peakCollectorForceKip, 3), unit: "kip", cite: [COLLECTOR_DIAGRAM_CITE, COLLECTOR_UNIT_SHEAR_CITE, COLLECTOR_WALL_SHEAR_CITE, givenV] },
    { key: "peak_collector_station_ft", label: "Station of peak collector force x_peak", value: roundTo(r.peakCollectorStationFt, 3), unit: "ft", cite: [COLLECTOR_DIAGRAM_CITE] },
    {
      key: "peak_collector_omega0_kip",
      label: "Peak overstrength collector axial force F_c,Omega0 = Omega_0 * |F_c|_max (+/-)",
      value: r.peakCollectorOmega0Kip !== null ? roundTo(r.peakCollectorOmega0Kip, 3) : null,
      unit: r.peakCollectorOmega0Kip !== null ? "kip" : null,
      cite: givenOmega0 ? [COLLECTOR_OVERSTRENGTH_CITE, COLLECTOR_DIAGRAM_CITE, givenV, givenOmega0] : [COLLECTOR_OVERSTRENGTH_CITE],
    },
    {
      key: "governing_collector_force_kip",
      label: `${r.missingCriteria.length ? "Partial" : "Governing"} collector axial force (${r.governingBasis})`,
      value: roundTo(r.governingCollectorForceKip, 3),
      unit: "kip",
      cite: givenOmega0 ? [COLLECTOR_OVERSTRENGTH_CITE, COLLECTOR_DIAGRAM_CITE, givenV, givenOmega0] : [COLLECTOR_DIAGRAM_CITE, givenV],
    },
    {
      key: "collector_utilization",
      label: "Collector axial utilization F_c,gov / C_avail",
      value: r.collectorUtilization !== null ? roundTo(r.collectorUtilization, 4) : null,
      unit: r.collectorUtilization !== null ? "ratio" : null,
      cite: givenCollectorCap ? [COLLECTOR_CAPACITY_CITE, ...(givenOmega0 ? [COLLECTOR_OVERSTRENGTH_CITE, givenOmega0] : [COLLECTOR_DIAGRAM_CITE]), givenCollectorCap] : [COLLECTOR_CAPACITY_CITE],
    },
    {
      key: "collector_passes",
      label: "Collector axial check within capacity",
      value: r.collectorPasses,
      unit: null,
      cite: givenCollectorCap ? [COLLECTOR_CAPACITY_CITE, givenCollectorCap] : [COLLECTOR_CAPACITY_CITE],
    },
    {
      key: "equilibrium_residual_kip",
      label: "End-of-line axial equilibrium residual F(L_line)",
      value: roundTo(r.equilibriumResidualKip, 6),
      unit: "kip",
      cite: [COLLECTOR_DIAGRAM_CITE],
    },
  ];

  for (const st of r.stations) {
    values.push(
      { key: `station_${st.index}_x_ft`, label: `Station ${st.index} (${st.label}) coordinate x`, value: roundTo(st.xFt, 3), unit: "ft", cite: [COLLECTOR_DIAGRAM_CITE] },
      { key: `station_${st.index}_force_kip`, label: `Station ${st.index} (${st.label}) base axial force F(x)`, value: roundTo(st.axialForceKip, 3), unit: "kip", cite: [COLLECTOR_DIAGRAM_CITE, givenV] },
    );
  }

  for (const seg of r.segments) {
    values.push(
      { key: `segment_${seg.index}_reaction_kip`, label: `Segment ${seg.id} lateral reaction R_${seg.index}`, value: roundTo(seg.reactionKip, 3), unit: "kip", cite: [COLLECTOR_WALL_SHEAR_CITE, givenV] },
      { key: `segment_${seg.index}_peak_drag_kip`, label: `Segment ${seg.id} peak base drag force (+/-)`, value: roundTo(seg.peakDragForceKip, 3), unit: "kip", cite: [COLLECTOR_DIAGRAM_CITE, givenV] },
      {
        key: `segment_${seg.index}_peak_drag_omega0_kip`,
        label: `Segment ${seg.id} peak overstrength drag force (+/-)`,
        value: seg.peakDragForceOmega0Kip !== null ? roundTo(seg.peakDragForceOmega0Kip, 3) : null,
        unit: seg.peakDragForceOmega0Kip !== null ? "kip" : null,
        cite: givenOmega0 ? [COLLECTOR_OVERSTRENGTH_CITE, givenV, givenOmega0] : [COLLECTOR_OVERSTRENGTH_CITE],
      },
    );
  }

  values.push(
    {
      key: "chord_moment_kip_ft",
      label: "Simple-span diaphragm bending moment M_u = w*L^2 / 8",
      value: r.chordMomentKipFt !== null ? roundTo(r.chordMomentKipFt, 3) : null,
      unit: r.chordMomentKipFt !== null ? "kip.ft" : null,
      cite: r.chordChecked ? [DIAPHRAGM_CHORD_MOMENT_CITE, givenV] : [DIAPHRAGM_CHORD_MOMENT_CITE],
    },
    {
      key: "chord_force_kip",
      label: "Diaphragm chord tension/compression force T_c = C_c = M_u / d",
      value: r.chordForceKip !== null ? roundTo(r.chordForceKip, 3) : null,
      unit: r.chordForceKip !== null ? "kip" : null,
      cite: r.chordChecked ? [DIAPHRAGM_CHORD_MOMENT_CITE, givenV] : [DIAPHRAGM_CHORD_MOMENT_CITE],
    },
    {
      key: "chord_utilization",
      label: "Diaphragm chord utilization T_c / C_chord",
      value: r.chordUtilization !== null ? roundTo(r.chordUtilization, 4) : null,
      unit: r.chordUtilization !== null ? "ratio" : null,
      cite: givenChordCap ? [DIAPHRAGM_CHORD_CAPACITY_CITE, DIAPHRAGM_CHORD_MOMENT_CITE, givenChordCap] : [DIAPHRAGM_CHORD_CAPACITY_CITE],
    },
    {
      key: "chord_passes",
      label: "Diaphragm chord check within capacity",
      value: r.chordPasses,
      unit: null,
      cite: givenChordCap ? [DIAPHRAGM_CHORD_CAPACITY_CITE, givenChordCap] : [DIAPHRAGM_CHORD_CAPACITY_CITE],
    },
  );

  const steps: CalcStepRow[] = [
    {
      label: "Uniform diaphragm unit shear v_d",
      detail: `v_d = V_line / L_line = ${roundTo(r.diaphragmReactionKip, 3)} / ${roundTo(r.lineLengthFt, 3)} = ${roundTo(r.diaphragmUnitShearKlf, 4)} klf`,
      cite: [COLLECTOR_UNIT_SHEAR_CITE, givenV],
    },
    {
      label: "Resisting segment unit shear v_w",
      detail: `Total resisting length L_w = ${roundTo(r.totalResistingLengthFt, 3)} ft across ${r.segments.length} segment(s) => v_w = ${roundTo(r.diaphragmReactionKip, 3)} / ${roundTo(r.totalResistingLengthFt, 3)} = ${roundTo(r.wallUnitShearKlf, 4)} klf; net slope inside resisting segments = v_d - v_w = ${roundTo(r.netWallSlopeKlf, 4)} klf`,
      cite: [COLLECTOR_WALL_SHEAR_CITE, givenV],
    },
    {
      label: "Collector axial force diagram F(x)",
      detail: r.stations.map((st) => `x=${roundTo(st.xFt, 2)} ft (${st.label}): F=${roundTo(st.axialForceKip, 3)} kip`).join("; "),
      cite: [COLLECTOR_DIAGRAM_CITE, givenV],
    },
    {
      label: "Equilibrium and peak collector demand",
      detail: `End-of-line equilibrium F(${roundTo(r.lineLengthFt, 2)} ft) = ${roundTo(r.equilibriumResidualKip, 6)} kip (sum R_i = ${roundTo(r.sumSegmentReactionsKip, 3)} kip); peak base collector force |F_c|_max = ${roundTo(r.peakCollectorForceKip, 3)} kip (+/-) at x = ${roundTo(r.peakCollectorStationFt, 2)} ft`,
      cite: [COLLECTOR_DIAGRAM_CITE, givenV],
    },
  ];

  if (r.omega0Applied && r.peakCollectorOmega0Kip !== null && givenOmega0) {
    steps.push({
      label: "Seismic overstrength collector force (§12.10.2.1)",
      detail: `F_c,Omega0 = Omega_0 * |F_c|_max = ${r.omega0Value} * ${roundTo(r.peakCollectorForceKip, 3)} = ${roundTo(r.peakCollectorOmega0Kip, 3)} kip (+/-)`,
      cite: [COLLECTOR_OVERSTRENGTH_CITE, givenOmega0, givenV],
    });
  }

  for (const seg of r.segments) {
    const omegaPart = seg.peakDragForceOmega0Kip !== null ? `, Omega_0 peak drag = ${roundTo(seg.peakDragForceOmega0Kip, 3)} kip` : "";
    steps.push({
      label: `Segment ${seg.id} [${roundTo(seg.startFt, 2)}, ${roundTo(seg.endFt, 2)}] ft`,
      detail: `L = ${roundTo(seg.lengthFt, 2)} ft, R = ${roundTo(seg.reactionKip, 3)} kip, F(start) = ${roundTo(seg.startForceKip, 3)} kip, F(end) = ${roundTo(seg.endForceKip, 3)} kip, peak base drag = ${roundTo(seg.peakDragForceKip, 3)} kip${omegaPart}`,
      cite: [COLLECTOR_WALL_SHEAR_CITE, COLLECTOR_DIAGRAM_CITE, ...(givenOmega0 ? [COLLECTOR_OVERSTRENGTH_CITE, givenOmega0] : [])],
    });
  }

  if (r.collectorUtilization !== null && r.collectorCapacityKip !== null && givenCollectorCap) {
    steps.push({
      label: "Collector axial utilization",
      detail: `D/C = ${roundTo(r.governingCollectorForceKip, 3)} / ${roundTo(r.collectorCapacityKip, 3)} = ${roundTo(r.collectorUtilization, 4)} (${r.collectorPasses ? "PASS" : "FAIL"})`,
      cite: [COLLECTOR_CAPACITY_CITE, givenCollectorCap],
    });
  }

  if (r.chordChecked && r.equivalentUniformLoadKlf !== null && r.chordMomentKipFt !== null && r.chordForceKip !== null && r.chordSpanFt !== null && r.diaphragmDepthFt !== null) {
    steps.push({
      label: "Diaphragm bending moment & chord force (§12.10.1)",
      detail: `${i.chord_support === "cantilever" ? "Cantilever w = V_line / L" : "Simple span w = 2*V_line / L"} = ${roundTo(r.equivalentUniformLoadKlf, 4)} klf over L = ${roundTo(r.chordSpanFt, 2)} ft => M_u = w*L^2/${i.chord_support === "cantilever" ? 2 : 8} = ${roundTo(r.chordMomentKipFt, 3)} kip.ft; T_c = C_c = M_u / d = ${roundTo(r.chordMomentKipFt, 3)} / ${roundTo(r.diaphragmDepthFt, 2)} = ${roundTo(r.chordForceKip, 3)} kip`,
      cite: [DIAPHRAGM_CHORD_MOMENT_CITE, givenV],
    });
    if (r.chordUtilization !== null && r.chordCapacityKip !== null && givenChordCap) {
      steps.push({
        label: "Diaphragm chord utilization",
        detail: `D/C = ${roundTo(r.chordForceKip, 3)} / ${roundTo(r.chordCapacityKip, 3)} = ${roundTo(r.chordUtilization, 4)} (${r.chordPasses ? "PASS" : "FAIL"})`,
        cite: [DIAPHRAGM_CHORD_CAPACITY_CITE, givenChordCap],
      });
    }
  }

  const issues: CalcIssueRow[] = [];
  if (r.missingCriteria.length && i.collector_capacity_kip) {
    issues.push(notChecked(`Collector comparison needs ${r.missingCriteria.join(", ")}. Give the governing collector axial demand from all applicable Fpx cases on the same basis as capacity.`));
  }
  if (!r.omega0Applied && i.sdc !== "A" && i.sdc !== "B") {
    issues.push(
      notChecked(
        r.loadCase === "wind"
          ? "load_case is wind and omega0 was not given, so ASCE 7-22 §12.10.2.1 seismic collector overstrength force F_c,Omega0 is not applicable / not checked."
          : "omega0 (ASCE 7-22 Table 12.2-1) was not given, so §12.10.2.1 seismic overstrength collector force F_c,Omega0 was not checked. Supply omega0 with its source for Seismic Design Categories C-F.",
      ),
    );
  }
  if (r.collectorUtilization === null && !i.collector_capacity_kip) {
    issues.push(
      notChecked(
        "collector_capacity_kip was not given, so collector axial utilization is not checked. Give collector_capacity_kip with its source on the same load basis as the demand.",
      ),
    );
  } else if (r.collectorPasses === false && r.collectorCapacityKip !== null && r.collectorUtilization !== null) {
    issues.push({
      severity: "error",
      message: `Collector axial demand (${roundTo(r.governingCollectorForceKip, 3)} kip) exceeds supplied collector_capacity_kip (${roundTo(r.collectorCapacityKip, 3)} kip); D/C = ${roundTo(r.collectorUtilization, 3)}.`,
      cite: [COLLECTOR_CAPACITY_CITE, ...(givenCollectorCap ? [givenCollectorCap] : [])],
    });
  }
  if (r.chordChecked && r.chordUtilization === null) {
    issues.push(
      notChecked(
        "chord_capacity_kip or load_basis was not given, so diaphragm chord axial utilization is not checked. Give chord_capacity_kip with its source on the same load basis as the demand.",
      ),
    );
  } else if (r.chordPasses === false && r.chordForceKip !== null && r.chordCapacityKip !== null && r.chordUtilization !== null) {
    issues.push({
      severity: "error",
      message: `Diaphragm chord force (${roundTo(r.chordForceKip, 3)} kip) exceeds supplied chord_capacity_kip (${roundTo(r.chordCapacityKip, 3)} kip); D/C = ${roundTo(r.chordUtilization, 3)}.`,
      cite: [DIAPHRAGM_CHORD_CAPACITY_CITE, ...(givenChordCap ? [givenChordCap] : [])],
    });
  }
  if (r.chordChecked && !r.diaphragmDepthExplicit) {
    issues.push({
      severity: "info",
      message: `diaphragm_depth_ft was omitted, so diaphragm chord lever arm d defaulted to line_length_ft (${roundTo(r.lineLengthFt, 2)} ft). Supply diaphragm_depth_ft where the chord spacing differs.`,
      cite: [DIAPHRAGM_CHORD_MOMENT_CITE],
    });
  }
  if (i.load_basis) {
    issues.push({
      severity: "info",
      message: `Load basis recorded as ${i.load_basis} (inputs are used as entered; no load-factor conversion is applied).`,
      cite: [],
    });
  }
  issues.push({ severity: "info", message: DIAPHRAGM_COLLECTOR_SCOPE_NOTE, cite: [COLLECTOR_DIAGRAM_CITE, COLLECTOR_OVERSTRENGTH_CITE] });
  issues.push({ severity: "info", message: DIAPHRAGM_COLLECTOR_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

const EX_SRC = "Synthetic value for the example (use project diaphragm analysis and ASCE 7-22 Table 12.2-1)";
export const DIAPHRAGM_COLLECTOR_EXAMPLE: DiaphragmCollectorInput = {
  line_length_ft: 80,
  diaphragm_reaction_kip: { value: 140, source: `${EX_SRC}: diaphragm reaction delivered to Grid Line A` },
  segments: [
    { id: "SW-1", start_ft: 10, end_ft: 25 },
    { id: "SW-2", start_ft: 45, end_ft: 65 },
  ],
  omega0: { value: 2.5, source: "ASCE 7-22 Table 12.2-1, system overstrength factor Omega_0 (example value)" },
  load_case: "seismic",
  sdc: "D",
  fpx_collector_kip: { value: 60, source: `${EX_SRC}: governing collector force from factored Fpx cases` },
  collector_capacity_kip: { value: 75, source: `${EX_SRC}: collector axial capacity` },
  chord_span_ft: 100,
  diaphragm_depth_ft: 80,
  chord_capacity_kip: { value: 50, source: `${EX_SRC}: diaphragm chord axial capacity` },
  load_basis: "LRFD",
};

export const DIAPHRAGM_COLLECTOR_CALC = defineCalc({
  id: DIAPHRAGM_COLLECTOR_CALC_ID,
  version: DIAPHRAGM_COLLECTOR_CALC_VERSION,
  domain: "struct",
  title: "Diaphragm collector (drag strut) and chord forces (ASCE 7-22 §12.10.1, §12.10.2)",
  summary:
    "ASCE 7-22 §12.10.2 piecewise-linear diaphragm collector (drag strut) axial force diagram across 1..N discontinuous vertical resisting segments (v_d = V_line / L_line, v_w = V_line / L_w, exact end-of-line equilibrium F(L_line) = 0), optional §12.10.2.1 seismic overstrength demand F_c,Omega0 = Omega_0 * |F_c|_max, optional §12.10.1 simple-span or cantilever diaphragm bending moment and chord force T_c = C_c = M_u/d, and optional collector/chord axial utilizations. Every load, Omega_0 and capacity carries its explicit { value, source }; omitted optional values return null with a Not checked warning.",
  codeFamily: null,
  needsModel: false,
  input: diaphragmCollectorInputSchema,
  example: DIAPHRAGM_COLLECTOR_EXAMPLE,
  references: DIAPHRAGM_COLLECTOR_REFERENCES,
  run: (input) => runDiaphragmCollector(input),
});
