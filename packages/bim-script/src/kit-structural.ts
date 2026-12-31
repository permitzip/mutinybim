import {
  STEEL_SHEAR_TAB_CALC_ID,
  STEEL_SHEAR_TAB_SHEET_ID,
  steelJoistProperties,
  steelShearTabInputSchema,
  steelShearTabInputsFromOptions,
  steelShearTabSheetOptions,
  equipmentOperatingMass,
  equipmentWeight,
  metalDeckChecks as checkMetalDecks,
  simpleBeamReactionBounds,
  type MetalDeckCheck,
  type SteelShearTabBasis,
  type SteelShearTabBeamWebResult,
  type SteelShearTabInput,
  type SteelShearTabLimitCheck,
  type SteelShearTabLimitState,
  type SteelShearTabResult,
  type SteelShearTabWeldResult,
} from "@permitzip/bim-pack-structural";
import { building, type PlanPoint } from "./kit-building";
import { ScriptRunError } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { onWorking } from "./working";
export type {
  AuthoredForce,
  AuthoredLength,
  AuthoredLineLoad,
  BoundedPartialLoad,
  BoundedPointLoad,
  EquipmentWeightInput,
  EquipmentWeightResult,
  SimpleBeamForceUnit,
  SimpleBeamLengthUnit,
  SimpleBeamLineLoadUnit,
  SimpleBeamReactionBound,
  SimpleBeamReactionBoundsInput,
  SimpleBeamReactionBoundsProvenance,
  SimpleBeamReactionBoundsResult,
  SimpleBeamReactionEnd,
  SteelShearTabBasis,
  SteelShearTabBeamWebResult,
  SteelShearTabInput,
  SteelShearTabLimitCheck,
  SteelShearTabLimitState,
  SteelShearTabResult,
  SteelShearTabWeldResult,
} from "@permitzip/bim-pack-structural";
import type { ScriptContext } from "./context";
import { padFooting } from "./kit-pad-footing";
import { wallFraming } from "./kit-wall-framing";
import { floorFraming } from "./kit-floor-framing";
import { houseFraming } from "./kit-house-framing";
import { roofFraming } from "./kit-roof-framing";
import { gravityTransfer } from "./kit-gravity-transfer";
import { lateralSystem } from "./kit-lateral";
import { connectorCatalog } from "./kit-connector-catalog";
import { connectors } from "./kit-connectors";
import { fireBlocking } from "./kit-fire-blocking";
import { wallBracing } from "./kit-wall-bracing";
import { framingCuts } from "./kit-framing-cuts";
import { serviceNetworks } from "./kit-service-networks";
import { serviceRoutes } from "./kit-service-routes";
import { woodOrder } from "./kit-wood-order";
import { lumberOrder } from "./kit-lumber-order";
import { woodFabrication } from "./kit-wood-fabrication";
import { woodEngineering } from "./kit-wood-engineering";
import { woodPurchase } from "./kit-wood-purchase";
import { woodHouse } from "./kit-wood-house";
import { roofUplift } from "./kit-roof-uplift";
import { foundationDepth } from "./kit-foundation-depth";
import { foundationLayout } from "./kit-foundation-layout";
import { masonry } from "./kit-masonry";
import { structuralSheetSet } from "./kit-structural-sheet-set";
import { steelFraming } from "./kit-steel-framing";
import { steelDecks } from "./kit-steel-deck";
import { woodDesign } from "./kit-wood-design";
import { woodMembers } from "./kit-wood-member";
import { woodProducts } from "./kit-wood-products";
import { measureIn, qty, to, type Measure, type UnitCode } from "@permitzip/bim-units";
import type { StructuralLoadCriteriaReadResult as StructuralPackLoadCriteriaReadResult, StructuralLoadCriterionKey, StructuralServiceabilityReadResult } from "@permitzip/bim-pack-structural";

export type { StructuralLoadCriterionKey, StructuralServiceabilityReadResult };

export interface StructuralServiceabilityInput {
  /** Optional single beam element id to evaluate; omit to evaluate every beam in the model. */
  readonly beamId?: string;
}

const SERVICEABILITY_KEYS = knownOptionKeys<StructuralServiceabilityInput>({ beamId: true });

export interface StructuralLoadCriteriaInput {
  /** Filter to one exact, stable model level id. */
  readonly levelId?: string;
}

export interface StructuralSimpleBeamFromCriteriaInput {
  /** Existing model beam id; its project level and straight horizontal span are read from the model. */
  readonly beamId: string;
  /** One stored category per run. Equipment allowance is rejected because it is not an actual equipment load. */
  readonly criterion: StructuralLoadCriterionKey;
  /** Explicit engineer/agent supplied tributary width. Never inferred from nearby geometry. */
  readonly tributaryWidth: Measure;
  /** The existing calculation is simply supported. This must be an explicit caller assertion. */
  readonly supportCondition: "simply_supported";
  /** Optional pair. With both absent, reactions and moment are calculated; deflection is omitted. */
  readonly elasticModulus?: Measure;
  readonly momentOfInertia?: Measure;
}

export interface StructuralSimpleBeamFromCriteriaResult {
  readonly calc: "struct.simple_beam";
  readonly beamId: string;
  readonly levelId: string;
  readonly levelName: string;
  readonly criterion: Exclude<StructuralLoadCriterionKey, "equipmentAllowance">;
  readonly criterionSource: string | null;
  readonly areaLoadPsf: number;
  readonly tributaryWidthFt: number;
  readonly lineLoadPlf: number;
  readonly spanFt: number;
  readonly governingLoadingStandard: StructuralPackLoadCriteriaReadResult["governingLoadingStandard"];
  readonly assumptions: {
    readonly supportCondition: "simply_supported";
    readonly loadCombinationApplied: false;
    readonly structuralSelfWeightIncluded: false;
    readonly otherCriteriaCombined: false;
    readonly modelMutated: false;
    readonly deflection: "calculated" | "not_calculated_missing_EI";
  };
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface StructuralLoadCriterionValue {
  readonly status: "unset" | "set";
  readonly value: number | null;
  readonly unit: "psf";
  readonly source: string | null;
}

export interface StructuralLoadCriteriaLevel {
  readonly levelId: string;
  readonly name: string;
  readonly elevationMm: number;
  readonly classification: "floor" | "roof" | null;
  readonly classificationEvidence: {
    readonly suggestion: "floor" | "roof" | null;
    readonly status: "suggested" | "unresolved" | "conflicting";
    readonly floorDeckIds: readonly string[];
    readonly roofDeckIds: readonly string[];
    readonly roofIds: readonly string[];
    readonly buildingStory: boolean | null;
  };
  readonly values: {
    readonly superimposedDeadLoad: StructuralLoadCriterionValue;
    readonly floorLiveLoad: StructuralLoadCriterionValue;
    readonly roofLiveLoad: StructuralLoadCriterionValue;
    readonly snowLoad: StructuralLoadCriterionValue;
    readonly equipmentAllowance: StructuralLoadCriterionValue;
  };
}

export interface StructuralLoadCriteriaReadResult {
  readonly recordStatus: "saved" | "not_saved";
  readonly appliedToAnalysis: false;
  readonly message: string;
  readonly governingLoadingStandard: StructuralPackLoadCriteriaReadResult["governingLoadingStandard"];
  readonly levels: readonly StructuralLoadCriteriaLevel[];
  readonly orphaned: readonly {
    readonly levelId: string;
    readonly classification: "floor" | "roof";
    readonly values: StructuralLoadCriteriaLevel["values"];
  }[];
}

/** Read the same saved, level-keyed criteria shown in Structural › Load Criteria. */
function loadCriteria(ctx: ScriptContext, input: StructuralLoadCriteriaInput = {}): StructuralLoadCriteriaReadResult {
  return ctx.read<StructuralLoadCriteriaReadResult>("structural.load_criteria", input);
}

/**
 * Evaluate structural beam serviceability deflections against the host's
 * shared firm/project policy context (`struct.deflection_limits` lookup table,
 * `design_limit` records, `code_of_record.structural`, and explicit member
 * criteria). Never ships copyrighted tables and explicitly distinguishes
 * `unavailable_library`, `missing_table`, and `invalid_table`.
 */
function serviceability(ctx: ScriptContext, spec: StructuralServiceabilityInput = {}): StructuralServiceabilityReadResult {
  assertKnownOptions(spec, SERVICEABILITY_KEYS, "structural.serviceability");
  return ctx.read<StructuralServiceabilityReadResult>("structural.serviceability", spec);
}

function positive(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${label} must be finite and greater than zero.`);
  return value;
}

function quantityIn(value: Measure, unit: UnitCode): number {
  // Script calls can arrive without TypeScript checks. An untagged number has no verifiable kind or unit.
  if (!value || typeof value !== "object" || typeof value.value !== "number" || typeof value.kind !== "string") {
    throw new Error(`Use a typed measure for ${unit}, such as units.ft(10) for tributary width or units.of(...) for E and I.`);
  }
  return measureIn(value, unit);
}

/**
 * Explicitly invokes the existing statics calculation with one saved area-load
 * criterion. This is not load assignment, a combination, or an automatic
 * recalculation. The model beam supplies only its verified level and straight
 * horizontal plan span; tributary width, support condition and any E/I values
 * remain explicit caller inputs.
 */
function simpleBeamFromCriteria(ctx: ScriptContext, input: StructuralSimpleBeamFromCriteriaInput): StructuralSimpleBeamFromCriteriaResult {
  if (input.criterion === "equipmentAllowance") {
    throw new Error("An equipment allowance is a project criterion, not actual equipment weight; this calculation needs a modeled point load or another explicit load input.");
  }
  if (input.supportCondition !== "simply_supported") {
    throw new Error("struct.simple_beam supports only an explicitly confirmed simply supported beam.");
  }

  const beam = ctx.model.find(input.beamId);
  if (!beam || beam.kind !== "beam") throw new Error(`Beam "${input.beamId}" is missing from the script's model read or is not a beam.`);
  const placement = beam.placement;
  if (!placement || placement.kind !== "line") throw new Error(`Beam "${input.beamId}" has no readable line geometry; a supported straight beam is required.`);
  const levelId = String(placement.levelId);
  const modelLevel = ctx.model.find(levelId);
  if (!modelLevel || modelLevel.kind !== "level") throw new Error(`Beam "${input.beamId}" refers to missing model level "${levelId}".`);
  if (beam.partition?.level && beam.partition.level !== modelLevel.name) throw new Error(`Beam "${input.beamId}" has inconsistent level identity between its partition and placement.`);
  if ((placement.startOffsetMm ?? 0) !== (placement.endOffsetMm ?? 0) || placement.topLevelId || placement.topSurface || placement.baseSurface) {
    throw new Error(`Beam "${input.beamId}" is sloped or surface-bound; this simple-beam workflow requires a horizontal member at constant elevation.`);
  }
  if (placement.rollDeg !== undefined && Math.abs(placement.rollDeg) > 1e-9) {
    throw new Error(`Beam "${input.beamId}" is rolled; this simple-beam workflow does not resolve its bending axis.`);
  }

  const criteria = ctx.read<StructuralLoadCriteriaReadResult>("structural.load_criteria", { levelId });
  const level = criteria.levels.find((candidate) => candidate.levelId === levelId);
  if (!level) throw new Error(`Structural Load Criteria could not resolve beam "${input.beamId}" at level "${levelId}".`);
  if (criteria.recordStatus !== "saved") throw new Error(`No saved Structural Load Criteria record exists for level "${level.name}" (${levelId}).`);
  if ((input.criterion === "floorLiveLoad" && level.classification !== "floor") ||
      ((input.criterion === "roofLiveLoad" || input.criterion === "snowLoad") && level.classification !== "roof")) {
    throw new Error(`${input.criterion} is not applicable to the saved ${level.classification ?? "unclassified"} level "${level.name}".`);
  }
  if (typeof input.criterion !== "string" || !Object.hasOwn(level.values, input.criterion)) throw new Error("Choose a single saved criterion: superimposedDeadLoad, floorLiveLoad, roofLiveLoad or snowLoad.");
  const stored = level.values[input.criterion];
  if (stored.status !== "set" || stored.value === null) throw new Error(`${input.criterion} is unset for level "${level.name}"; no load is inferred.`);
  if (!Number.isFinite(stored.value) || stored.value < 0) throw new Error(`${input.criterion} is not a finite nonnegative psf value.`);

  const spanMm = Math.hypot(placement.end.x - placement.start.x, placement.end.y - placement.start.y);
  const spanFt = positive(to(qty("length", spanMm, "mm"), "ft"), `Beam "${input.beamId}" span`);
  const tributaryWidthFt = positive(quantityIn(input.tributaryWidth, "ft"), "Explicit tributary width");
  const lineLoadPlf = stored.value * tributaryWidthFt;
  if (!Number.isFinite(lineLoadPlf) || lineLoadPlf < 0) throw new Error("The psf × ft conversion did not produce a finite nonnegative plf load.");

  const elasticModulusKsi = input.elasticModulus === undefined ? undefined : positive(quantityIn(input.elasticModulus, "ksi"), "Elastic modulus E");
  const momentInertiaIn4 = input.momentOfInertia === undefined ? undefined : positive(quantityIn(input.momentOfInertia, "in4"), "Moment of inertia I");
  if ((elasticModulusKsi === undefined) !== (momentInertiaIn4 === undefined)) {
    throw new Error("Deflection requires both E and I. Supply both explicitly, or omit both to calculate statics only.");
  }

  const calculation = ctx.calc({
    calc: "struct.simple_beam",
    inputs: {
      span_ft: spanFt,
      uniform_plf: lineLoadPlf,
      ...(elasticModulusKsi !== undefined && momentInertiaIn4 !== undefined
        ? { elastic_modulus_ksi: elasticModulusKsi, moment_inertia_in4: momentInertiaIn4 }
        : {}),
    },
  });

  return {
    calc: "struct.simple_beam",
    beamId: input.beamId,
    levelId,
    levelName: level.name,
    criterion: input.criterion,
    criterionSource: stored.source,
    areaLoadPsf: stored.value,
    tributaryWidthFt,
    lineLoadPlf,
    spanFt,
    governingLoadingStandard: criteria.governingLoadingStandard,
    assumptions: {
      supportCondition: "simply_supported",
      loadCombinationApplied: false,
      structuralSelfWeightIncluded: false,
      otherCriteriaCombined: false,
      modelMutated: false,
      deflection: elasticModulusKsi === undefined ? "not_calculated_missing_EI" : "calculated",
    },
    calculation,
  };
}

/** A partial read cannot establish whether a type formula overrides the instance. */
function equipmentMass(ctx: ScriptContext, partId: string): Measure | null {
  const part = ctx.model.find(partId);
  if (part?.kind !== "part") return null;
  const type = ctx.model.find(part.typeId);
  if (type?.kind !== "part_type") return null;
  const value = equipmentOperatingMass(part, type);
  return value === null ? null : { kind: "mass", value };
}

/**
 * Every metal deck (or those named) against the weight, allowable load and span entered on it: `ok`, `over` or
 * `not_checked`, with the reason. Wind uplift and diaphragm shear are never checked. Include beams and slabs in reads.
 */
function metalDeckChecks(ctx: ScriptContext, deckIds?: string | readonly string[]): MetalDeckCheck[] {
  const ids = deckIds === undefined ? undefined : typeof deckIds === "string" ? [deckIds] : deckIds;
  return onWorking(ctx, "structural.metalDeckChecks", (model) => checkMetalDecks(model, ids));
}

export interface SteelJoistSpec {
  readonly role: "joist" | "girder";
  readonly level: string;
  readonly from: PlanPoint;
  readonly to: PlanPoint;
  readonly mark: string;
  readonly width: Measure;
  readonly depth: Measure;
  /** Uniform line loads for a joist, forces per panel point for a girder. */
  readonly totalLoad: Measure;
  readonly liveLoad: Measure;
  readonly startOffset?: Measure;
  readonly endOffset?: Measure;
  readonly id?: string;
}

const JOIST_KEYS = knownOptionKeys<SteelJoistSpec>({
  role: true, level: true, from: true, to: true, mark: true, width: true, depth: true,
  totalLoad: true, liveLoad: true, startOffset: true, endOffset: true, id: true,
});

/** Place one coordination envelope with the same top line and offsets as a beam. */
function steelJoist(ctx: ScriptContext, spec: SteelJoistSpec): string {
  assertKnownOptions(spec, JOIST_KEYS, "structural.steelJoist");
  const { role, totalLoad, liveLoad, mark, ...placement } = spec;
  if (typeof mark !== "string" || !mark.trim()) throw new Error("Give the steel joist or girder a mark.");
  for (const size of [spec.width, spec.depth]) {
    if (size?.kind !== "length" || !Number.isFinite(size.value) || size.value <= 0) throw new Error("Give positive lengths for the envelope width and depth.");
  }
  return building.beam(ctx, { ...placement, mark: mark.trim(), ...steelJoistProperties(role, totalLoad, liveLoad) });
}

export interface SteelShearTabSourcedValue {
  readonly value: number;
  readonly source: string;
}

export interface SteelShearTabCheckSpec {
  readonly basis?: SteelShearTabBasis;
  readonly shear_kip: number;
  readonly bolt_count: number;
  readonly bolt_diameter_in: number;
  readonly bolt_fnv_ksi: SteelShearTabSourcedValue;
  readonly hole_diameter_in?: number;
  readonly bolt_spacing_in: number;
  readonly edge_vertical_in: number;
  readonly edge_horizontal_in: number;
  readonly eccentricity_in?: number;
  readonly plate_thickness_in: number;
  readonly plate_length_in: number;
  readonly plate_fy_ksi: SteelShearTabSourcedValue;
  readonly plate_fu_ksi: SteelShearTabSourcedValue;
  readonly deformation_considered?: boolean;
  readonly weld_size_in?: number;
  readonly weld_fexx_ksi?: SteelShearTabSourcedValue;
  readonly beam_web_thickness_in?: number;
  readonly beam_fy_ksi?: SteelShearTabSourcedValue;
  readonly beam_fu_ksi?: SteelShearTabSourcedValue;
  readonly beam_edge_vertical_in?: number;
}

export interface SteelShearTabCheckResult {
  readonly calc: "struct.steel_shear_tab";
  readonly basis: SteelShearTabBasis;
  readonly demandKip: number;
  readonly governingLimitState: SteelShearTabLimitState;
  readonly governingLimitStateLabel: string;
  readonly governingAvailableKip: number;
  readonly utilization: number;
  readonly passes: boolean;
  readonly holeDiameterIn: number;
  readonly plateDuctilityLimitIn: number;
  readonly plateDuctilityOk: boolean;
  readonly conventionalEccentricityOk: boolean | null;
  readonly checks: readonly SteelShearTabLimitCheck[];
  readonly weldShear: SteelShearTabWeldResult | null;
  readonly beamWebBearing: SteelShearTabBeamWebResult | null;
  readonly warnings: readonly string[];
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface SteelShearTabBlockSpec extends SteelShearTabCheckSpec {
  readonly mark?: string;
}

export interface SteelShearTabBlock {
  readonly template: "struct.steel_shear_tab";
  readonly options: Readonly<Record<string, string | number | boolean>>;
}

const STEEL_SHEAR_TAB_CHECK_KEYS = knownOptionKeys<SteelShearTabCheckSpec>({
  basis: true,
  shear_kip: true,
  bolt_count: true,
  bolt_diameter_in: true,
  bolt_fnv_ksi: true,
  hole_diameter_in: true,
  bolt_spacing_in: true,
  edge_vertical_in: true,
  edge_horizontal_in: true,
  eccentricity_in: true,
  plate_thickness_in: true,
  plate_length_in: true,
  plate_fy_ksi: true,
  plate_fu_ksi: true,
  deformation_considered: true,
  weld_size_in: true,
  weld_fexx_ksi: true,
  beam_web_thickness_in: true,
  beam_fy_ksi: true,
  beam_fu_ksi: true,
  beam_edge_vertical_in: true,
});

const STEEL_SHEAR_TAB_BLOCK_KEYS = knownOptionKeys<SteelShearTabBlockSpec>({
  basis: true,
  shear_kip: true,
  bolt_count: true,
  bolt_diameter_in: true,
  bolt_fnv_ksi: true,
  hole_diameter_in: true,
  bolt_spacing_in: true,
  edge_vertical_in: true,
  edge_horizontal_in: true,
  eccentricity_in: true,
  plate_thickness_in: true,
  plate_length_in: true,
  plate_fy_ksi: true,
  plate_fu_ksi: true,
  deformation_considered: true,
  weld_size_in: true,
  weld_fexx_ksi: true,
  beam_web_thickness_in: true,
  beam_fy_ksi: true,
  beam_fu_ksi: true,
  beam_edge_vertical_in: true,
  mark: true,
});

/**
 * Evaluate an AISC 360-22 Chapter J conventional single-plate bolted shear
 * connection (shear tab) in LRFD or ASD through `struct.steel_shear_tab`.
 */
function steelShearTabCheck(ctx: ScriptContext, spec: SteelShearTabCheckSpec): SteelShearTabCheckResult {
  const call = "structural.steelShearTabCheck";
  assertKnownOptions(spec, STEEL_SHEAR_TAB_CHECK_KEYS, call);
  const calculation = ctx.calc({ calc: STEEL_SHEAR_TAB_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`${call}: ${calculation.reason}`);
  const detail = calculation.run.detail as SteelShearTabResult;
  return {
    calc: STEEL_SHEAR_TAB_CALC_ID,
    basis: detail.basis,
    demandKip: detail.shearKip,
    governingLimitState: detail.governingLimitState,
    governingLimitStateLabel: detail.governingLimitStateLabel,
    governingAvailableKip: detail.governingAvailableKip,
    utilization: detail.utilization,
    passes: detail.passes,
    holeDiameterIn: detail.holeDiameterIn,
    plateDuctilityLimitIn: detail.plateDuctilityLimitIn,
    plateDuctilityOk: detail.plateDuctilityOk,
    conventionalEccentricityOk: detail.conventionalEccentricityOk,
    checks: detail.checks,
    weldShear: detail.weldShear,
    beamWebBearing: detail.beamWebBearing,
    warnings: calculation.run.issues.filter((issue) => issue.severity === "warning").map((issue) => issue.message),
    calculation,
  };
}

/**
 * Build a validated live calculation sheet block payload (`{ template, options }`)
 * for `documents.placeCalcBlock` using `struct.steel_shear_tab`.
 */
function steelShearTabBlock(spec: SteelShearTabBlockSpec): SteelShearTabBlock {
  const call = "structural.steelShearTabBlock";
  assertKnownOptions(spec, STEEL_SHEAR_TAB_BLOCK_KEYS, call);
  const { mark, ...calcInputs } = spec;
  const parsed = steelShearTabInputSchema.safeParse(calcInputs as SteelShearTabInput);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ScriptRunError(`${call}: ${first ? `${first.path.join(".") || "input"}: ${first.message}` : "invalid inputs"}`);
  }
  const options = steelShearTabSheetOptions({ ...(calcInputs as SteelShearTabInput), ...(mark !== undefined ? { mark } : {}) });
  const roundTrip = steelShearTabInputsFromOptions(options);
  if ("refused" in roundTrip) throw new ScriptRunError(`${call}: ${roundTrip.refused}`);
  return { template: STEEL_SHEAR_TAB_SHEET_ID, options };
}

/** Structural script kit. Reads are subject to the script's declared model slice. */
export const structural = Object.freeze({ loadCriteria, serviceability, simpleBeamFromCriteria, simpleBeamReactionBounds, equipmentMass, equipmentWeight, metalDeckChecks, steelJoist, steelShearTabCheck, steelShearTabBlock, ...padFooting, ...serviceNetworks, ...woodHouse, ...woodPurchase, ...woodFabrication, ...woodEngineering, ...wallFraming, ...woodDesign, ...woodMembers, ...woodProducts, ...floorFraming, ...roofFraming, ...gravityTransfer, ...lateralSystem, ...connectors, ...roofUplift, ...connectorCatalog, ...fireBlocking, ...lumberOrder, ...wallBracing, ...framingCuts, ...serviceRoutes, ...woodOrder, ...houseFraming, ...steelFraming, ...steelDecks, ...foundationLayout, ...foundationDepth, ...masonry, ...structuralSheetSet });
