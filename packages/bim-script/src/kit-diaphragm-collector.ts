// SPDX-License-Identifier: Apache-2.0
import type { RunResult } from "@permitzip/bim-calc";
import {
  DIAPHRAGM_COLLECTOR_CALC_ID,
  DIAPHRAGM_COLLECTOR_SHEET_ID,
  diaphragmCollectorInputSchema,
  diaphragmCollectorInputsFromOptions,
  diaphragmCollectorSheetOptions,
} from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

/** A numeric design value with its explicit provenance (table, report, or calculation source). */
export interface DiaphragmCollectorSourcedValue {
  readonly value: number;
  readonly source: string;
}

/** One vertical lateral-force-resisting segment (shear wall or braced frame) along the collector line. */
export interface DiaphragmCollectorSegmentSpec {
  readonly id: string;
  readonly start_ft: number;
  readonly end_ft: number;
}

/** Input specification for `structural.diaphragmCollectorCheck` (`struct.asce7_diaphragm_collector`). */
export interface DiaphragmCollectorCheckSpec {
  /** Total diaphragm depth along the collector/wall line L_line, ft. */
  readonly line_length_ft: number;
  /** Total diaphragm lateral force V_line delivered to this line, kip, with its source. */
  readonly diaphragm_reaction_kip: DiaphragmCollectorSourcedValue;
  /** Non-overlapping vertical lateral-force-resisting segments along [0, line_length_ft]. */
  readonly segments: readonly DiaphragmCollectorSegmentSpec[];
  /** Optional system overstrength factor Omega_0 (ASCE 7-22 Table 12.2-1, >= 1.0) for seismic §12.10.2.1. */
  readonly sdc?: "A" | "B" | "C" | "D" | "E" | "F";
  readonly fpx_collector_kip?: DiaphragmCollectorSourcedValue;
  readonly chord_support?: "simple_span" | "cantilever";
  readonly omega0?: DiaphragmCollectorSourcedValue;
  /** Lateral load case: "seismic" (default) or "wind". */
  readonly load_case?: "seismic" | "wind";
  /** Optional collector axial capacity C_avail, kip, with its source. */
  readonly collector_capacity_kip?: DiaphragmCollectorSourcedValue;
  /** Optional simple-span diaphragm span L perpendicular to the collector line, ft, for chord force T_c = C_c = M_u / d. */
  readonly chord_span_ft?: number;
  /** Optional diaphragm depth d for chord force, ft (defaults to line_length_ft when chord_span_ft is given). */
  readonly diaphragm_depth_ft?: number;
  /** Optional diaphragm chord axial capacity C_chord, kip, with its source. */
  readonly chord_capacity_kip?: DiaphragmCollectorSourcedValue;
  /** Optional load basis label ("ASD" or "LRFD"; informational, no scaling applied). */
  readonly load_basis?: "ASD" | "LRFD";
}

/** Input specification for `structural.diaphragmCollectorBlock`. */
export interface DiaphragmCollectorBlockSpec extends DiaphragmCollectorCheckSpec {
  /** Optional line/grid mark appended to the calculation sheet block title (e.g. "Grid Line A"). */
  readonly mark?: string;
}

/** Ready-to-place live sheet block descriptor for `documents.placeCalcBlock`. */
export interface DiaphragmCollectorBlock {
  readonly template: string;
  readonly options: Readonly<Record<string, string | number>>;
}

const SOURCED_KEYS = knownOptionKeys<DiaphragmCollectorSourcedValue>({ value: true, source: true });
const SEGMENT_KEYS = knownOptionKeys<DiaphragmCollectorSegmentSpec>({ id: true, start_ft: true, end_ft: true });
const CHECK_KEYS = knownOptionKeys<DiaphragmCollectorCheckSpec>({
  line_length_ft: true,
  diaphragm_reaction_kip: true,
  segments: true,
  omega0: true,
  sdc: true,
  fpx_collector_kip: true,
  chord_support: true,
  load_case: true,
  collector_capacity_kip: true,
  chord_span_ft: true,
  diaphragm_depth_ft: true,
  chord_capacity_kip: true,
  load_basis: true,
});
const BLOCK_KEYS = knownOptionKeys<DiaphragmCollectorBlockSpec>({
  line_length_ft: true,
  diaphragm_reaction_kip: true,
  segments: true,
  omega0: true,
  sdc: true,
  fpx_collector_kip: true,
  chord_support: true,
  load_case: true,
  collector_capacity_kip: true,
  chord_span_ft: true,
  diaphragm_depth_ft: true,
  chord_capacity_kip: true,
  load_basis: true,
  mark: true,
});

function checkNestedOptions(spec: DiaphragmCollectorCheckSpec, helper: string): void {
  if (spec.diaphragm_reaction_kip && typeof spec.diaphragm_reaction_kip === "object") {
    assertKnownOptions(spec.diaphragm_reaction_kip, SOURCED_KEYS, `${helper}.diaphragm_reaction_kip`);
  }
  if (spec.fpx_collector_kip && typeof spec.fpx_collector_kip === "object") {
    assertKnownOptions(spec.fpx_collector_kip, SOURCED_KEYS, `${helper}.fpx_collector_kip`);
  }
  if (spec.omega0 && typeof spec.omega0 === "object") {
    assertKnownOptions(spec.omega0, SOURCED_KEYS, `${helper}.omega0`);
  }
  if (spec.collector_capacity_kip && typeof spec.collector_capacity_kip === "object") {
    assertKnownOptions(spec.collector_capacity_kip, SOURCED_KEYS, `${helper}.collector_capacity_kip`);
  }
  if (spec.chord_capacity_kip && typeof spec.chord_capacity_kip === "object") {
    assertKnownOptions(spec.chord_capacity_kip, SOURCED_KEYS, `${helper}.chord_capacity_kip`);
  }
  if (Array.isArray(spec.segments)) {
    spec.segments.forEach((seg, idx) => {
      if (seg && typeof seg === "object") {
        assertKnownOptions(seg, SEGMENT_KEYS, `${helper}.segments[${idx}]`);
      }
    });
  }
}

/**
 * Run ASCE/SEI 7-22 §12.10.1 & §12.10.2 diaphragm collector (drag strut) axial
 * force diagram, optional §12.10.2.1 overstrength demands, and optional chord
 * force calculation via `struct.asce7_diaphragm_collector`. Read only.
 */
function diaphragmCollectorCheck(ctx: ScriptContext, spec: DiaphragmCollectorCheckSpec): RunResult {
  assertKnownOptions(spec, CHECK_KEYS, "structural.diaphragmCollectorCheck");
  checkNestedOptions(spec, "structural.diaphragmCollectorCheck");
  return ctx.calc({ calc: DIAPHRAGM_COLLECTOR_CALC_ID, inputs: spec });
}

/**
 * Build a live calculation sheet block descriptor (`{ template, options }`) for
 * `struct.asce7_diaphragm_collector` ready to pass directly to
 * `documents.placeCalcBlock`. Validates options fail-closed up front and chunks
 * `segments_json` automatically when longer than the option length limit.
 */
function diaphragmCollectorBlock(spec: DiaphragmCollectorBlockSpec): DiaphragmCollectorBlock {
  const helper = "structural.diaphragmCollectorBlock";
  assertKnownOptions(spec, BLOCK_KEYS, helper);
  checkNestedOptions(spec, helper);
  const { mark, ...inputs } = spec;
  if (mark !== undefined && typeof mark !== "string") {
    throw new ScriptRunError(`${helper}: mark must be a string when supplied.`);
  }
  const parsed = diaphragmCollectorInputSchema.safeParse(inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ScriptRunError(`${helper}: ${first ? `${first.path.join(".") || "spec"}: ${first.message}` : "invalid inputs"}`);
  }
  const options = diaphragmCollectorSheetOptions(parsed.data, mark);
  const roundTrip = diaphragmCollectorInputsFromOptions(options);
  if ("refused" in roundTrip) throw new ScriptRunError(`${helper}: ${roundTrip.refused}`);
  return { template: DIAPHRAGM_COLLECTOR_SHEET_ID, options };
}

export const diaphragmCollectorKit = Object.freeze({ diaphragmCollectorCheck, diaphragmCollectorBlock });
