import {
  SEISMIC_DRIFT_CALC_ID,
  STEEL_TENSION_GUSSET_CALC_ID,
  steelJoistProperties,
  equipmentOperatingMass,
  equipmentWeight,
  metalDeckChecks as checkMetalDecks,
  seismicDriftInputSchema,
  seismicDriftSheetOptions,
  simpleBeamReactionBounds,
  steelTensionGussetInputSchema,
  steelTensionGussetSheetOptions,
  type BoltGrade,
  type MetalDeckCheck,
  type PDeltaStatus,
  type SeismicDriftResult,

  W_COLUMN_SHEET_ID,
  W_COLUMN_STRENGTH_CALC_ID,
  wColumnInputsFromOptions,
  wColumnSheetOptions,
  wColumnStrengthInputSchema,
  type WColumnElementStability,
  type WColumnFlexureAxisResult,
  type WColumnSectionInput,
  type WColumnStrengthInput,
  type WColumnStrengthResult,
  STEEL_SHEAR_TAB_CALC_ID,
  STEEL_SHEAR_TAB_SHEET_ID,
  steelShearTabInputSchema,
  steelShearTabInputsFromOptions,
  steelShearTabSheetOptions,
  type SteelShearTabBasis,
  type SteelShearTabBeamWebResult,
  type SteelShearTabInput,
  type SteelShearTabLimitCheck,
  type SteelShearTabLimitState,
  type SteelShearTabResult,
  type SteelShearTabWeldResult,
  STEEL_BASE_PLATE_CALC_ID,
  STEEL_BASE_PLATE_SHEET_ID,
  steelBasePlateInputSchema,
  steelBasePlateSheetOptions,
  steelBasePlateSheetSpec,
  type SteelBasePlateInput,
  type SteelBasePlateRegime,
  type SteelBasePlateResult,
  type SteelTensionGussetResult,
} from "@permitzip/bim-pack-structural";
import { building, type PlanPoint } from "./kit-building";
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
  PDeltaStatus,
  SeismicDriftResult,
  SeismicDriftStoryResult,
  SteelShearTabBasis,
  SteelShearTabBeamWebResult,
  SteelShearTabInput,
  SteelShearTabLimitCheck,
  SteelShearTabLimitState,
  SteelShearTabResult,
  SteelShearTabWeldResult,

  SteelBasePlateBasis,
  SteelBasePlateInput,
  SteelBasePlateRegime,
  SteelBasePlateResult,
  BoltGrade,
  GussetBucklingRegime,
  LimitStateCheckStatus,
  ShearLagBasis,
  SteelTensionGussetResult,
  TensionGussetCheckRow,
} from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";
import { padFooting } from "./kit-pad-footing";
import { rcBeam } from "./kit-rc-beam";
import { rcBeamTorsionKit } from "./kit-rc-beam-torsion";
import { ndsTimberColumn } from "./kit-nds-timber-column";
import { deepBeamStmKit } from "./kit-deep-beam-stm";
export type {
  DeepBeamStmAnchorageMode,
  DeepBeamStmBarSize,
  DeepBeamStmBlockResult,
  DeepBeamStmBlockSpec,
  DeepBeamStmCheckName,
  DeepBeamStmCheckResult,
  DeepBeamStmControllingEnd,
  DeepBeamStmGoverningEnd,
  DeepBeamStmLoadConfiguration,
  DeepBeamStmNodeFaceSummary,
  DeepBeamStmResult,
  DeepBeamStmSpec,
  DeepBeamStmStatus,
} from "./kit-deep-beam-stm";
export type {
  RcBeamTorsionBlockResult,
  RcBeamTorsionBlockSpec,
  RcBeamTorsionCheckResult,
  RcBeamTorsionResult,
  RcBeamTorsionSectionType,
  RcBeamTorsionSpec,
  RcBeamTorsionStatus,
  RcBeamTorsionType,
} from "./kit-rc-beam-torsion";
import { rcCorbelBracketKit } from "./kit-rc-corbel-bracket";
export type {
  RcCorbelBarSize,
  RcCorbelBracketBlockResult,
  RcCorbelBracketBlockSpec,
  RcCorbelBracketDetail,
  RcCorbelBracketResult,
  RcCorbelBracketSpec,
  RcCorbelConcreteType,
  RcCorbelGoverningAscCriterion,
  RcCorbelInterfaceCondition,
  RcCorbelStatus,
} from "./kit-rc-corbel-bracket";
import { slabOnGradeDesignKit } from "./kit-slab-on-grade";
export type {
  SlabOnGradeComplianceStatus,
  SlabOnGradeDesignBlockResult,
  SlabOnGradeDesignBlockSpec,
  SlabOnGradeDesignDetail,
  SlabOnGradeDesignResult,
  SlabOnGradeDesignSpec,
  SlabOnGradeGoverningCase,
  SlabOnGradeLoadPosition,
} from "./kit-slab-on-grade";
export type {
  NdsTimberColumnBearingAdvisory,
  NdsTimberColumnBlockResult,
  NdsTimberColumnBlockSpec,
  NdsTimberColumnCheckResult,
  NdsTimberColumnCheckSpec,
  NdsTimberColumnDesignBasis,
  NdsTimberColumnGoverningAxis,
  NdsTimberColumnMemberType,
  NdsTimberColumnPresetId,
  NdsTimberColumnResult,
  NdsTimberColumnStatus,
} from "./kit-nds-timber-column";
import { snowLoads } from "./kit-snow-loads";
export type {
  Asce7SnowLoadsBlockResult,
  Asce7SnowLoadsCheckResult,
  Asce7SnowLoadsResult,
  Asce7SnowLoadsSpec,
  SnowCapacityStatus,
  SnowGoverningCase,
  SnowLoadsSourcedValue,
  SnowRiskCategory,
  SnowRoofExposure,
  SnowRoofGeometry,
  SnowStepDriftResult,
  SnowSurfaceType,
  SnowTerrainCategory,
  SnowThermalCondition,
  SnowUnbalancedGableResult,
} from "./kit-snow-loads";
import { rcShearWall } from "./kit-rc-shear-wall";
import { eccentricBoltGroup } from "./kit-eccentric-bolt-group";
export type {
  BoltDesignMethod,
  BoltDiameterIn,
  BoltGoverningLimitState,
  BoltHoleType,
  EccentricBoltCoordSpec,
  EccentricBoltForceDetail,
  EccentricBoltGridSpec,
  EccentricBoltGroupBlockResult,
  EccentricBoltGroupCheckResult,
  EccentricBoltGroupCheckSpec,
  EccentricBoltGroupOutputItem,
  EccentricBoltGroupResult,
  EccentricBoltGroupStatus,
  EccentricBoltPlateBearingSpec,
  EccentricBoltSlipCriticalSpec,
  SlipSurfaceClass,
} from "./kit-eccentric-bolt-group";
import { eccentricWeldGroup } from "./kit-eccentric-weld-group";
export type {
  EccentricWeldBaseMetalResult,
  EccentricWeldBaseMetalSpec,
  EccentricWeldBaseMetalState,
  EccentricWeldDesignMethod,
  EccentricWeldElectrode,
  EccentricWeldGroupBlockResult,
  EccentricWeldGroupCheckResult,
  EccentricWeldGroupCheckSpec,
  EccentricWeldGroupResult,
  EccentricWeldGroupShape,
  EccentricWeldOutputItem,
  EccentricWeldPresetShape,
  EccentricWeldSegmentSpec,
  EccentricWeldStatus,
} from "./kit-eccentric-weld-group";
import { steelDeckSdiKit } from "./kit-steel-deck-sdi";
export type {
  SteelDeckBareProperties,
  SteelDeckConcreteType,
  SteelDeckCustomPropertiesSpec,
  SteelDeckDesignMethod,
  SteelDeckFlexureMode,
  SteelDeckGage,
  SteelDeckProfile,
  ModeledSteelDeckSpec,
  SteelDeckSdiBlockResult,
  SteelDeckSdiBlockSpec,
  SteelDeckSdiCheckResult,
  SteelDeckSdiCheckSpec,
  SteelDeckSdiResult,
  SteelDeckSdiStatus,
  SteelDeckSpanCondition,
  SteelDeckUnshoredLimit,
} from "./kit-steel-deck-sdi";
export type {
  RcBeamAsMinStatus,
  RcBeamBarSize,
  RcBeamBlockResult,
  RcBeamCheckResult,
  RcBeamCheckSpec,
  RcBeamDuctilityClass,
  RcBeamMinShearSteelStatus,
  RcBeamOutputItem,
  RcBeamResult,
  RcBeamSectionBehavior,
  RcBeamSourcedValue,
  RcBeamStatus,
  RcBeamStirrupsSpec,
  RcBeamTensionBarsSpec,
} from "./kit-rc-beam";
import { windVerticalKit } from "./kit-wind-vertical";
import { aciPunchingShearKit } from "./kit-aci-punching-shear";
export type {
  RcShearWallBarSize,
  RcShearWallBlockResult,
  RcShearWallBoundaryBarsSpec,
  RcShearWallCategory,
  RcShearWallCheckResult,
  RcShearWallCheckSpec,
  RcShearWallDuctilityClass,
  RcShearWallOutputItem,
  RcShearWallResult,
  RcShearWallSbeMethod,
  RcShearWallSbeStatus,
  RcShearWallShearCapMode,
  RcShearWallSourcedValue,
  RcShearWallStatus,
  RcShearWallWebBarsSpec,
} from "./kit-rc-shear-wall";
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
import { steelFabrication } from "./kit-steel-fabrication";
import { woodFabrication } from "./kit-wood-fabrication";
import { woodEngineering } from "./kit-wood-engineering";
import { woodPurchase } from "./kit-wood-purchase";
import { woodHouse } from "./kit-wood-house";
import { roofUplift } from "./kit-roof-uplift";
import { foundationDepth } from "./kit-foundation-depth";
import { foundationLayout } from "./kit-foundation-layout";
import { masonry } from "./kit-masonry";
import { structuralSheetSet } from "./kit-structural-sheet-set";
import { aciAnchorBoltKit } from "./kit-aci-anchor-bolt";
export type {
  AciAnchorBoltBlockOptions,
  AciAnchorBoltBlockSpec,
  AciAnchorBoltCheckResult,
  AciAnchorBoltCheckSpec,
  AciAnchorBoltResult,
  AnchorSteelGrade,
  EdgeReinforcementType,
  ShearLimitState,
  SideFaceBlowoutStatus,
  SupplementaryReinforcementCondition,
  TensionLimitState,
} from "./kit-aci-anchor-bolt";
import { steelFraming } from "./kit-steel-framing";
import { steelDecks } from "./kit-steel-deck";
import { steelMomentConnectionKit } from "./kit-steel-moment-connection";
import { steelBuilding } from "./kit-steel-building";
import { steelOptions } from "./kit-steel-options";
import { woodDesign } from "./kit-wood-design";
import { woodMembers } from "./kit-wood-member";
import { woodProducts } from "./kit-wood-products";
import { loadCombinationKit } from "./kit-load-combinations";
import { diaphragmCollectorKit } from "./kit-diaphragm-collector";
export type {
  DiaphragmCollectorBlock,
  DiaphragmCollectorBlockSpec,
  DiaphragmCollectorCheckSpec,
  DiaphragmCollectorSegmentSpec,
  DiaphragmCollectorSourcedValue,
} from "./kit-diaphragm-collector";
import { woodShearWallKit } from "./kit-wood-shear-wall";
import { measureIn, qty, to, type Measure, type UnitCode } from "@permitzip/bim-units";
import type { StructuralLoadCriteriaReadResult as StructuralPackLoadCriteriaReadResult, StructuralLoadCriterionKey, StructuralServiceabilityReadResult } from "@permitzip/bim-pack-structural";

export type { StructuralLoadCriterionKey, StructuralServiceabilityReadResult, WColumnElementStability, WColumnFlexureAxisResult, WColumnStrengthResult };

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

export interface SeismicDriftSourcedInput {
  readonly value: number;
  readonly source: string;
}

export interface SeismicDriftStorySpec {
  readonly name: string;
  readonly story_height_ft: number;
  readonly elastic_displacement_in: number;
  readonly gravity_load_px_kip?: number;
  readonly story_shear_vx_kip?: number;
}

export interface SeismicDriftCheckSpec {
  readonly cd: SeismicDriftSourcedInput;
  readonly ie: SeismicDriftSourcedInput;
  readonly allowable_drift_ratio?: SeismicDriftSourcedInput;
  readonly beta?: SeismicDriftSourcedInput;
  readonly stories: readonly SeismicDriftStorySpec[];
}

export interface SeismicDriftCheckResult {
  readonly calc: "struct.asce7_seismic_drift";
  readonly passes: boolean | null;
  readonly governingPDeltaStatus: PDeltaStatus;
  readonly detail: SeismicDriftResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface SeismicDriftBlockSpec extends SeismicDriftCheckSpec {
  /** Optional mark appended to the sheet block heading (e.g. "3-Story Frame"). */
  readonly mark?: string;
  /** Optional explicit sheet block title; defaults to an ASCE 7-22 §12.8.6–12.8.7 heading. */
  readonly title?: string;
}

export interface SeismicDriftBlockOptions {
  readonly template: "struct.asce7_seismic_drift";
  readonly title: string;
  readonly options: Readonly<Record<string, string | number>>;
}

const SEISMIC_SOURCED_KEYS = knownOptionKeys<SeismicDriftSourcedInput>({ value: true, source: true });
const SEISMIC_DRIFT_STORY_KEYS = knownOptionKeys<SeismicDriftStorySpec>({
  name: true,
  story_height_ft: true,
  elastic_displacement_in: true,
  gravity_load_px_kip: true,
  story_shear_vx_kip: true,
});
const SEISMIC_DRIFT_CHECK_KEYS = knownOptionKeys<SeismicDriftCheckSpec>({
  cd: true,
  ie: true,
  allowable_drift_ratio: true,
  beta: true,
  stories: true,
});
const SEISMIC_DRIFT_BLOCK_KEYS = knownOptionKeys<SeismicDriftBlockSpec>({
  cd: true,
  ie: true,
  allowable_drift_ratio: true,
  beta: true,
  stories: true,
  mark: true,
  title: true,
});

function assertNestedSeismicDriftSpec(spec: SeismicDriftCheckSpec, who: string): void {
  for (const key of ["cd", "ie", "allowable_drift_ratio", "beta"] as const) {
    const val = spec[key];
    if (val !== undefined && typeof val === "object" && val !== null) {
      assertKnownOptions(val, SEISMIC_SOURCED_KEYS, `${who} ${key}`);
    }
  }
  if (Array.isArray(spec.stories)) {
    spec.stories.forEach((story, idx) => {
      if (story && typeof story === "object") {
        assertKnownOptions(story, SEISMIC_DRIFT_STORY_KEYS, `${who} stories[${idx}]`);
      }
    });
  }
}

/**
 * Run ASCE/SEI 7-22 §12.8.6 story drift, Table 12.12-1 allowable drift, and
 * §12.8.7 P-Delta stability coefficient (`struct.asce7_seismic_drift`) via
 * `ctx.calc`. Every code coefficient carries `{ value, source }`; omitted
 * `allowable_drift_ratio` or per-story P_x/V_x returns null / "not_checked"
 * with explicit "Not checked" warnings. Read only.
 */
function seismicDriftCheck(ctx: ScriptContext, spec: SeismicDriftCheckSpec): SeismicDriftCheckResult {
  assertKnownOptions(spec, SEISMIC_DRIFT_CHECK_KEYS, "structural.seismicDriftCheck");
  assertNestedSeismicDriftSpec(spec, "structural.seismicDriftCheck");
  const calculation = ctx.calc({ calc: SEISMIC_DRIFT_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`${SEISMIC_DRIFT_CALC_ID} did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as SeismicDriftResult;
  return {
    calc: SEISMIC_DRIFT_CALC_ID,
    passes: detail.passes,
    governingPDeltaStatus: detail.governingPDeltaStatus,
    detail,
    calculation,
  };
}

/**
 * Build flat live calculation sheet block options (`template`, `title`,
 * `options`) for `struct.asce7_seismic_drift`, chunking `stories_json` when
 * longer than 400 characters. Pass directly to `documents.placeCalcBlock`.
 */
function seismicDriftBlock(spec: SeismicDriftBlockSpec): SeismicDriftBlockOptions {
  assertKnownOptions(spec, SEISMIC_DRIFT_BLOCK_KEYS, "structural.seismicDriftBlock");
  assertNestedSeismicDriftSpec(spec, "structural.seismicDriftBlock");
  const { mark, title, ...rawInputs } = spec;
  const parsed = seismicDriftInputSchema.safeParse(rawInputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ScriptRunError(`structural.seismicDriftBlock: ${first ? `${first.path.join(".") || "spec"}: ${first.message}` : "invalid inputs"}`);
  }
  const cleanMark = typeof mark === "string" && mark.trim() ? mark.trim() : undefined;
  const resolvedTitle =
    typeof title === "string" && title.trim()
      ? title.trim()
      : cleanMark
        ? `SEISMIC STORY DRIFT & P-DELTA (ASCE 7-22 §12.8.6–12.8.7) — ${cleanMark.toUpperCase()}`
        : "SEISMIC STORY DRIFT & P-DELTA (ASCE 7-22 §12.8.6–12.8.7)";
  return {
    template: SEISMIC_DRIFT_CALC_ID,
    title: resolvedTitle,
    options: seismicDriftSheetOptions(parsed.data, cleanMark),
  };
}

export interface SteelShearTabSourcedValue {
  readonly value: number;
  readonly source: string;
}

export interface SteelTensionGussetSourcedInput {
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
  readonly beam_edge_horizontal_in?: number;
}

export interface SteelShearTabCheckResult {
  readonly calc: "struct.steel_shear_tab";
  readonly boltCoefficient: number | null;
  readonly status: "PASS" | "FAIL" | "INCOMPLETE" | "OUTSIDE LIMITS";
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
  readonly designEccentricityIn: number | null;
  readonly horizontalEdgeOk: boolean;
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
  beam_edge_horizontal_in: true,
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
  beam_edge_horizontal_in: true,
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
    status: detail.status,
    boltCoefficient: detail.boltCoefficient,
    holeDiameterIn: detail.holeDiameterIn,
    plateDuctilityLimitIn: detail.plateDuctilityLimitIn,
    plateDuctilityOk: detail.plateDuctilityOk,
    conventionalEccentricityOk: detail.conventionalEccentricityOk,
    designEccentricityIn: detail.designEccentricityIn,
    horizontalEdgeOk: detail.horizontalEdgeOk,
    checks: detail.checks,
    weldShear: detail.weldShear,
    beamWebBearing: detail.beamWebBearing,
    warnings: calculation.run.issues.filter((issue) => issue.severity === "warning").map((issue) => issue.message),
    calculation,
  };
}

export interface SteelTensionGussetCheckSpec {
  readonly connection_type: "bolted" | "welded";
  readonly tu_kip: number;
  readonly pu_comp_kip?: number;
  readonly brace_pn_kip?: SteelTensionGussetSourcedInput;
  readonly ag_in2: number;
  readonly t_brace_in: number;
  readonly x_bar_in: number;
  readonly fy_brace_ksi: number;
  readonly fu_brace_ksi: number;
  readonly length_ft?: number;
  readonly r_min_in?: number;
  readonly u_override?: SteelTensionGussetSourcedInput;
  readonly u_bs?: 1 | 0.5;
  readonly brace_block_shear_mode?: "symmetric_two_plane" | "single_edge_plane";
  readonly t_gusset_in: number;
  readonly fy_gusset_ksi: number;
  readonly fu_gusset_ksi: number;
  readonly gusset_max_width_in?: number;
  readonly gusset_le_in?: number;
  readonly gusset_lv_in?: number;
  readonly whitmore_buckling_length_in?: number;
  readonly thornton_l1_in?: number;
  readonly thornton_l2_in?: number;
  readonly thornton_l3_in?: number;
  readonly k_gusset?: number;
  readonly d_bolt_in?: number;
  readonly d_hole_in?: number;
  readonly bolt_grade?: BoltGrade;
  readonly fnv_ksi?: number;
  readonly n_shear_planes?: 1 | 2;
  readonly n_rows?: number;
  readonly n_lines?: number;
  readonly s_in?: number;
  readonly g_in?: number;
  readonly le_in?: number;
  readonly lv_in?: number;
  readonly weld_size_in?: number;
  readonly fexx_ksi?: number;
  readonly weld_length_in?: number;
  readonly n_weld_lines?: number;
  readonly weld_width_in?: number;
  readonly weld_sides?: 1 | 2;
}

export interface SteelTensionGussetCheckResult {
  readonly calc: "struct.steel_tension_gusset";
  readonly passes: boolean;
  readonly governingLimitState: string;
  readonly governingDcr: number;
  readonly detail: SteelTensionGussetResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface SteelTensionGussetBlockSpec extends SteelTensionGussetCheckSpec {
  /** Optional mark appended to the sheet block heading (e.g. "BR-1 (2L4x4x3/8)"). */
  readonly mark?: string;
  /** Optional explicit sheet block title; defaults to an AISC 360-22 Ch. D & J heading. */
  readonly title?: string;
}

export interface SteelTensionGussetBlockOptions {
  readonly template: "struct.steel_tension_gusset";
  readonly title: string;
  readonly options: Readonly<Record<string, string | number>>;
}

const TENSION_GUSSET_SOURCED_KEYS = knownOptionKeys<SteelTensionGussetSourcedInput>({ value: true, source: true });
const TENSION_GUSSET_CHECK_KEYS = knownOptionKeys<SteelTensionGussetCheckSpec>({
  connection_type: true,
  tu_kip: true,
  pu_comp_kip: true,
  brace_pn_kip: true,
  ag_in2: true,
  t_brace_in: true,
  x_bar_in: true,
  fy_brace_ksi: true,
  fu_brace_ksi: true,
  length_ft: true,
  r_min_in: true,
  u_override: true,
  u_bs: true,
  brace_block_shear_mode: true,
  t_gusset_in: true,
  fy_gusset_ksi: true,
  fu_gusset_ksi: true,
  gusset_max_width_in: true,
  gusset_le_in: true,
  gusset_lv_in: true,
  whitmore_buckling_length_in: true,
  thornton_l1_in: true,
  thornton_l2_in: true,
  thornton_l3_in: true,
  k_gusset: true,
  d_bolt_in: true,
  d_hole_in: true,
  bolt_grade: true,
  fnv_ksi: true,
  n_shear_planes: true,
  n_rows: true,
  n_lines: true,
  s_in: true,
  g_in: true,
  le_in: true,
  lv_in: true,
  weld_size_in: true,
  fexx_ksi: true,
  weld_length_in: true,
  n_weld_lines: true,
  weld_width_in: true,
  weld_sides: true,
});
const TENSION_GUSSET_BLOCK_KEYS = knownOptionKeys<SteelTensionGussetBlockSpec>({
  connection_type: true,
  tu_kip: true,
  pu_comp_kip: true,
  brace_pn_kip: true,
  ag_in2: true,
  t_brace_in: true,
  x_bar_in: true,
  fy_brace_ksi: true,
  fu_brace_ksi: true,
  length_ft: true,
  r_min_in: true,
  u_override: true,
  u_bs: true,
  brace_block_shear_mode: true,
  t_gusset_in: true,
  fy_gusset_ksi: true,
  fu_gusset_ksi: true,
  gusset_max_width_in: true,
  gusset_le_in: true,
  gusset_lv_in: true,
  whitmore_buckling_length_in: true,
  thornton_l1_in: true,
  thornton_l2_in: true,
  thornton_l3_in: true,
  k_gusset: true,
  d_bolt_in: true,
  d_hole_in: true,
  bolt_grade: true,
  fnv_ksi: true,
  n_shear_planes: true,
  n_rows: true,
  n_lines: true,
  s_in: true,
  g_in: true,
  le_in: true,
  lv_in: true,
  weld_size_in: true,
  fexx_ksi: true,
  weld_length_in: true,
  n_weld_lines: true,
  weld_width_in: true,
  weld_sides: true,
  mark: true,
  title: true,
});

function assertNestedTensionGussetSpec(spec: SteelTensionGussetCheckSpec, who: string): void {
  if (spec.brace_pn_kip) assertKnownOptions(spec.brace_pn_kip, TENSION_GUSSET_SOURCED_KEYS, `${who} brace_pn_kip`);
  if (spec.u_override !== undefined && typeof spec.u_override === "object" && spec.u_override !== null) {
    assertKnownOptions(spec.u_override, TENSION_GUSSET_SOURCED_KEYS, `${who} u_override`);
  }
}

/**
 * Run AISC 360-22 Chapters D, E & J and AISC Manual Part 9 LRFD tension brace
 * and gusset plate checks (`struct.steel_tension_gusset`) via `ctx.calc`.
 * Supports both bolted and welded connections, Whitmore section tension/block
 * shear, optional §D1 slenderness (L/r <= 300), and optional Thornton gusset
 * compression buckling. Read only.
 */
function steelTensionGussetCheck(ctx: ScriptContext, spec: SteelTensionGussetCheckSpec): SteelTensionGussetCheckResult {
  assertKnownOptions(spec, TENSION_GUSSET_CHECK_KEYS, "structural.steelTensionGussetCheck");
  assertNestedTensionGussetSpec(spec, "structural.steelTensionGussetCheck");
  const calculation = ctx.calc({ calc: STEEL_TENSION_GUSSET_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`${STEEL_TENSION_GUSSET_CALC_ID} did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as SteelTensionGussetResult;
  return {
    calc: STEEL_TENSION_GUSSET_CALC_ID,
    passes: detail.passes,
    governingLimitState: detail.governingCheckId,
    governingDcr: detail.governingDcr,
    detail,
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

export type SteelColumnSectionSpec = WColumnSectionInput;
export type SteelColumnCheckSpec = WColumnStrengthInput;
export type SteelColumnBlockSpec = Omit<WColumnStrengthInput, "catalogue" | "designation"> & {
  readonly section: SteelColumnSectionSpec;
};

export interface SteelColumnBlock {
  readonly template: typeof W_COLUMN_SHEET_ID;
  readonly options: Readonly<Record<string, string | number>>;
}

export interface SteelColumnCheckResult {
  readonly calc: typeof W_COLUMN_STRENGTH_CALC_ID;
  readonly result: WColumnStrengthResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

const STEEL_COLUMN_SECTION_KEYS = knownOptionKeys<SteelColumnSectionSpec>({
  fabrication: true,
  designation: true, source: true, a_in2: true, d_in: true, bf_in: true, tf_in: true, tw_in: true,
  h_in: true, kdes_in: true, bf_2tf: true, h_tw: true, ix_in4: true, iy_in4: true, rx_in: true, ry_in: true,
  sx_in3: true, sy_in3: true, zx_in3: true, zy_in3: true, j_in4: true, cw_in6: true, rts_in: true, ho_in: true,
});

const STEEL_COLUMN_CHECK_KEYS = knownOptionKeys<SteelColumnCheckSpec>({
  mark: true, design_basis: true, section: true, designation: true, catalogue: true,
  fy_ksi: true, e_ksi: true, g_ksi: true, lx_ft: true, ly_ft: true, lz_ft: true,
  kx: true, ky: true, kz: true, lb_ft: true, cb: true, pr_kip: true, mux_kip_ft: true, muy_kip_ft: true,
});

const STEEL_COLUMN_BLOCK_KEYS = knownOptionKeys<SteelColumnBlockSpec>({
  mark: true, design_basis: true, section: true,
  fy_ksi: true, e_ksi: true, g_ksi: true, lx_ft: true, ly_ft: true, lz_ft: true,
  kx: true, ky: true, kz: true, lb_ft: true, cb: true, pr_kip: true, mux_kip_ft: true, muy_kip_ft: true,
});

/**
 * Evaluate a wide-flange steel column per AISC 360-22 Chapter E (compression)
 * and optional Chapter H1-1 (combined axial + biaxial flexure) via `ctx.calc`.
 */
function steelColumnCheck(ctx: ScriptContext, spec: SteelColumnCheckSpec): SteelColumnCheckResult {
  const helper = "structural.steelColumnCheck";
  assertKnownOptions(spec, STEEL_COLUMN_CHECK_KEYS, helper);
  if (spec.section !== undefined) assertKnownOptions(spec.section, STEEL_COLUMN_SECTION_KEYS, `${helper}.section`);
  const calculation = ctx.calc({ calc: W_COLUMN_STRENGTH_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`${helper}: ${calculation.reason}`);
  return {
    calc: W_COLUMN_STRENGTH_CALC_ID,
    result: calculation.run.detail as WColumnStrengthResult,
    calculation,
  };
}

export interface SteelBasePlateCheckResult {
  readonly calc: "struct.steel_base_plate";
  readonly status: SteelBasePlateResult["status"];
  readonly regime: SteelBasePlateRegime;
  readonly detail: SteelBasePlateResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface SteelBasePlateBlockSpec extends SteelBasePlateInput {
  /** Optional piece/column mark appended to the calc block title (e.g. "BP-1 / Col A1"). */
  readonly mark?: string;
}

export interface SteelBasePlateBlock {
  readonly template: "struct.steel_base_plate";
  readonly options: Readonly<Record<string, string | number>>;
}

const SOURCED_KEYS = knownOptionKeys<{ readonly value: number; readonly source: string }>({ value: true, source: true });
const STEEL_BASE_PLATE_CHECK_KEYS = knownOptionKeys<SteelBasePlateInput>({
  basis: true,
  section: true,
  column_d_in: true,
  column_bf_in: true,
  plate_n_in: true,
  plate_b_in: true,
  plate_thickness_in: true,
  plate_fy_ksi: true,
  concrete_fc_ksi: true,
  support_area_a2_in2: true,
  axial_kip: true,
  moment_kip_ft: true,
  anchor_edge_distance_in: true,
  anchor_group_available_kip: true,
});
const STEEL_BASE_PLATE_BLOCK_KEYS = knownOptionKeys<SteelBasePlateBlockSpec>({
  basis: true,
  section: true,
  column_d_in: true,
  column_bf_in: true,
  plate_n_in: true,
  plate_b_in: true,
  plate_thickness_in: true,
  plate_fy_ksi: true,
  concrete_fc_ksi: true,
  support_area_a2_in2: true,
  axial_kip: true,
  moment_kip_ft: true,
  anchor_edge_distance_in: true,
  anchor_group_available_kip: true,
  mark: true,
});

function assertBasePlateNested(spec: SteelBasePlateInput, helper: string): void {
  if (spec.anchor_group_available_kip && typeof spec.anchor_group_available_kip === "object") {
    assertKnownOptions(spec.anchor_group_available_kip, SOURCED_KEYS, `${helper} anchor_group_available_kip`);
  }
  if (spec.plate_fy_ksi && typeof spec.plate_fy_ksi === "object") {
    assertKnownOptions(spec.plate_fy_ksi, SOURCED_KEYS, `${helper} plate_fy_ksi`);
  }
  if (spec.concrete_fc_ksi && typeof spec.concrete_fc_ksi === "object") {
    assertKnownOptions(spec.concrete_fc_ksi, SOURCED_KEYS, `${helper} concrete_fc_ksi`);
  }
}

/**
 * Check a steel column base plate per AISC 360-22 §J8 (concrete bearing) and
 * AISC Design Guide 1 (3rd Ed.) plate flexural yielding across LRFD or ASD,
 * supporting concentric compression, small-moment eccentricity (e <= e_crit),
 * and large-moment eccentricity with tension anchor rods (e > e_crit). Read only.
 */
function steelBasePlateCheck(ctx: ScriptContext, spec: SteelBasePlateInput): SteelBasePlateCheckResult {
  assertKnownOptions(spec, STEEL_BASE_PLATE_CHECK_KEYS, "structural.steelBasePlateCheck");
  assertBasePlateNested(spec, "structural.steelBasePlateCheck");
  const calculation = ctx.calc({ calc: STEEL_BASE_PLATE_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`struct.steel_base_plate did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as SteelBasePlateResult;
  return {
    calc: STEEL_BASE_PLATE_CALC_ID,
    status: detail.status,
    regime: detail.regime,
    detail,
    calculation,
  };
}

/**
 * Build a live AISC 360-22 steel column calculation sheet block (`struct.w_column_strength`)
 * for `documents.placeCalcBlock`. Validates fail-closed using the shared schema.
 */
function steelColumnBlock(spec: SteelColumnBlockSpec): SteelColumnBlock {
  const helper = "structural.steelColumnBlock";
  assertKnownOptions(spec, STEEL_COLUMN_BLOCK_KEYS, helper);
  if (spec.section === null || typeof spec.section !== "object" || Array.isArray(spec.section)) {
    throw new ScriptRunError(`${helper}: section must be an explicit doubly-symmetric I-section object.`);
  }
  assertKnownOptions(spec.section, STEEL_COLUMN_SECTION_KEYS, `${helper}.section`);
  const options = wColumnSheetOptions(spec);
  const back = wColumnInputsFromOptions(options);
  if ("refused" in back) throw new ScriptRunError(`${helper}: ${back.refused}`);
  const parsed = wColumnStrengthInputSchema.safeParse(back.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ScriptRunError(`${helper}: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "invalid options"}`);
  }
  return { template: W_COLUMN_SHEET_ID, options };
}

/**
 * Build a live `struct.steel_base_plate` sheet calculation block payload
 * (`{ template, options }`) for `documents.placeCalcBlock`. Validates all
 * geometry, material provenance, and equilibrium constraints up front.
 */
function steelBasePlateBlock(spec: SteelBasePlateBlockSpec): SteelBasePlateBlock {
  assertKnownOptions(spec, STEEL_BASE_PLATE_BLOCK_KEYS, "structural.steelBasePlateBlock");
  assertBasePlateNested(spec, "structural.steelBasePlateBlock");
  const { mark, ...input } = spec;
  if (mark !== undefined && typeof mark !== "string") {
    throw new ScriptRunError("structural.steelBasePlateBlock: mark must be a string.");
  }
  const parsed = steelBasePlateInputSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ScriptRunError(
      `structural.steelBasePlateBlock: ${first ? `${first.path.join(".") || "spec"}: ${first.message}` : "invalid input"}`,
    );
  }
  const options = steelBasePlateSheetOptions(input, mark);
  const preview = steelBasePlateSheetSpec({ options });
  if ("refused" in preview) throw new ScriptRunError(`structural.steelBasePlateBlock: ${preview.refused}`);
  return { template: STEEL_BASE_PLATE_SHEET_ID, options };
}

/**
 * Validate AISC 360-22 steel tension brace & gusset plate inputs and build
 * flat live calculation sheet block options (`template`, `title`, `options`)
 * ready to pass to `documents.placeCalcBlock`.
 */
function steelTensionGussetBlock(spec: SteelTensionGussetBlockSpec): SteelTensionGussetBlockOptions {
  assertKnownOptions(spec, TENSION_GUSSET_BLOCK_KEYS, "structural.steelTensionGussetBlock");
  assertNestedTensionGussetSpec(spec, "structural.steelTensionGussetBlock");
  const { mark, title, ...rawInputs } = spec;
  const parsed = steelTensionGussetInputSchema.safeParse(rawInputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ScriptRunError(`structural.steelTensionGussetBlock: ${first ? `${first.path.join(".") || "spec"}: ${first.message}` : "invalid inputs"}`);
  }
  const cleanMark = typeof mark === "string" && mark.trim() ? mark.trim() : undefined;
  const resolvedTitle =
    typeof title === "string" && title.trim()
      ? title.trim()
      : cleanMark
        ? `STEEL TENSION BRACE & GUSSET (AISC 360-22) — ${cleanMark.toUpperCase()}`
        : "STEEL TENSION BRACE & GUSSET (AISC 360-22)";
  return {
    template: STEEL_TENSION_GUSSET_CALC_ID,
    title: resolvedTitle,
    options: steelTensionGussetSheetOptions(parsed.data, cleanMark),
  };
}

/** Structural script kit. Reads are subject to the script's declared model slice. */
export const structural = Object.freeze({
  loadCriteria,
  serviceability,
  simpleBeamFromCriteria,
  simpleBeamReactionBounds,
  seismicDriftCheck,
  seismicDriftBlock,
  equipmentMass,
  equipmentWeight,
  metalDeckChecks,
  steelJoist,
  steelColumnCheck,
  steelColumnBlock,
  steelShearTabCheck,
  steelShearTabBlock,
  steelBasePlateCheck,
  steelBasePlateBlock,
  steelTensionGussetCheck,
  steelTensionGussetBlock,
  ...padFooting,
  ...rcBeam,
  ...rcBeamTorsionKit,
  ...ndsTimberColumn,
  ...diaphragmCollectorKit,
  ...aciPunchingShearKit,
  ...steelMomentConnectionKit,
  ...aciAnchorBoltKit,
  ...woodShearWallKit,
  ...snowLoads,
  ...rcShearWall,
  ...eccentricBoltGroup,
  ...eccentricWeldGroup,
  ...steelDeckSdiKit,
  ...deepBeamStmKit,
  ...rcCorbelBracketKit,
  ...slabOnGradeDesignKit,
  ...windVerticalKit,
  ...loadCombinationKit,
  ...serviceNetworks,
  ...woodHouse,
  ...woodPurchase,
  ...steelFabrication,
  ...woodFabrication,
  ...woodEngineering,
  ...wallFraming,
  ...woodDesign,
  ...woodMembers,
  ...woodProducts,
  ...floorFraming,
  ...roofFraming,
  ...gravityTransfer,
  ...lateralSystem,
  ...connectors,
  ...roofUplift,
  ...connectorCatalog,
  ...fireBlocking,
  ...lumberOrder,
  ...wallBracing,
  ...framingCuts,
  ...serviceRoutes,
  ...woodOrder,
  ...houseFraming,
  ...steelFraming,
  ...steelDecks,
  ...steelOptions,
  ...steelBuilding,
  ...foundationLayout,
  ...foundationDepth,
  ...masonry,
  ...structuralSheetSet,
});
