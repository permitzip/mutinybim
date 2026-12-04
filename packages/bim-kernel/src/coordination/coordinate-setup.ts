import { KIND_UNITS, convert } from "@permitzip/bim-units";
import { z } from "zod";
import { sha256HexOf } from "../authorship/canonical";
import { canonicalJson } from "../canonical";
import { INTERNAL_ORIGIN, modelToShared, siteOf, type SharedCoordinates, type SiteFrame, type SitePoint } from "../site";
import type { SpaceDesignCommand } from "../spaces/space-commands";
import { sourceToModel } from "../spaces/space-geometry";
import { PINNED_DRAWING_PROVIDER, type UnderlayCalibration } from "../spaces/types";
import type { ModelState } from "../types";
import { drawingReceiptMatches, type DrawingIntakeReceipt, type PinnedDrawingFeature } from "./drawing-intake";

const token = z.string().trim().min(1).max(200).regex(/^[^\u0000-\u001f]+$/);
const position = z.number().finite().min(-1e12).max(1e12);
const angle = z.number().finite().min(-360).max(360);
const point = z.object({ x: position, y: position, z: position }).strict();
const shared = z.object({ eastWest: position, northSouth: position, elevation: position }).strict();
const siteSchema = z.object({ basePoint: point, basePointShared: shared, trueNorthDeg: angle, verticalDatum: token }).strict();
const frames = z.object({ modelId: token, levelId: token }).strict();
const tolerance = z.object({ value: z.number().finite().positive(), unit: z.enum(KIND_UNITS.length) }).strict();
const controlPoint = z.object({ id: token, source: point, expectedSharedMm: shared }).strict();
const setup = z.object({
  frame: frames,
  /** Source XY/Z values are in this drawing unit. PDF points additionally need a printed scale. */
  sourceUnit: z.enum([...KIND_UNITS.length, "pdf-point"]),
  realPerPaper: z.number().finite().min(1e-6).max(50_000).optional(),
  sourceOrigin: point,
  /** Where the source origin lands in the model's existing millimetre frame. */
  modelOriginMm: point,
  /** Counter-clockwise from drawing +X to model +X in the plan. */
  rotationDeg: angle,
  site: siteSchema,
  controlPoints: z.array(controlPoint).min(2).max(64),
  tolerance,
}).strict();

export type DrawingCoordinateSetup = z.input<typeof setup>;
type SiteAlignment = z.output<typeof siteSchema>;

export interface DrawingControlResidual {
  readonly id: string;
  readonly actualSharedMm: SharedCoordinates;
  readonly horizontalMm: number;
  readonly verticalMm: number;
  readonly distanceMm: number;
}

export interface DrawingCoordinateReview {
  readonly ok: boolean;
  readonly toleranceMm: number;
  readonly controls: readonly DrawingControlResidual[];
  readonly message: string;
}

/** An immutable JSON sidecar. The host persists it alongside the pinned drawing receipt. */
export interface AcceptedDrawingCoordinates {
  readonly version: 1;
  readonly id: string;
  readonly status: "accepted";
  readonly receiptId: string;
  readonly acceptedBy: string;
  readonly setup: DrawingCoordinateSetup;
  readonly evidence: DrawingCoordinateReview;
}

export interface NormalizedDrawingFeatures {
  readonly receiptId: string;
  readonly coordinateSetupId: string;
  readonly source: DrawingIntakeReceipt["source"];
  readonly frame: DrawingCoordinateSetup["frame"];
  readonly features: readonly PinnedDrawingFeature[];
}

const siteFrame = (site: SiteAlignment): SiteFrame => ({
  basePoint: site.basePoint, basePointShared: site.basePointShared, trueNorthDeg: site.trueNorthDeg,
  surveyPoint: INTERNAL_ORIGIN, crs: { verticalDatum: site.verticalDatum },
});

/** Refuses to guess the vertical datum; supply one explicitly if the project does not already record it. */
export function drawingSiteAlignment(site: SiteFrame, verticalDatum = site.crs?.verticalDatum): SiteAlignment {
  return siteSchema.parse({ basePoint: site.basePoint, basePointShared: site.basePointShared, trueNorthDeg: site.trueNorthDeg, verticalDatum });
}

function underlayCalibration(input: DrawingCoordinateSetup): UnderlayCalibration {
  const { sourceOrigin, modelOriginMm, sourceUnit, realPerPaper, rotationDeg } = input;
  const mmPerUnit = sourceUnit === "pdf-point" ? convert(1 / 72, "in", "mm") * (realPerPaper ?? 0) : convert(1, sourceUnit, "mm");
  return { sourceOrigin, modelOrigin: modelOriginMm, rotationDeg, mmPerUnit, method: sourceUnit === "pdf-point" ? "stated_scale" : "cad_units" };
}

function modelPoint(input: DrawingCoordinateSetup, cal: UnderlayCalibration, p: SitePoint): SitePoint {
  return { ...sourceToModel(cal, p), z: input.modelOriginMm.z + (p.z - input.sourceOrigin.z) * cal.mmPerUnit };
}

function horizontalSpanMm(input: DrawingCoordinateSetup, cal: UnderlayCalibration): number {
  let span = 0;
  for (const [i, a] of input.controlPoints.entries()) {
    for (const b of input.controlPoints.slice(i + 1)) span = Math.max(span, Math.hypot(a.source.x - b.source.x, a.source.y - b.source.y) * cal.mmPerUnit);
  }
  return span;
}

function reviewPinnedCoordinates(receipt: DrawingIntakeReceipt, input: DrawingCoordinateSetup): DrawingCoordinateReview {
  const toleranceMm = convert(input.tolerance.value, input.tolerance.unit, "mm");
  const refused = (message: string): DrawingCoordinateReview => ({ ok: false, toleranceMm, controls: [], message });
  if (!Number.isFinite(toleranceMm) || toleranceMm <= 0 || toleranceMm > 1000) return refused("Use a finite setup tolerance of no more than 1000 mm.");
  if (receipt.source.units !== null && input.sourceUnit !== receipt.source.units) return refused("Setup units disagree with the pinned drawing units.");
  if (receipt.source.format === "pdf" && (input.sourceUnit !== "pdf-point" || input.realPerPaper === undefined)) return refused("A PDF setup needs a stated paper-to-model scale.");
  if (receipt.source.format === "dxf" && (input.sourceUnit === "pdf-point" || input.realPerPaper !== undefined)) return refused("A DXF setup uses length units, not a paper scale.");
  if (receipt.source.format === "pdf" && (input.sourceOrigin.z !== 0 || input.controlPoints.some((cp) => cp.source.z !== 0))) return refused("PDF page points must be in the source page plane.");
  if (new Set(input.controlPoints.map((cp) => cp.id)).size !== input.controlPoints.length ||
    new Set(input.controlPoints.map((cp) => canonicalJson([cp.source.x, cp.source.y]))).size !== input.controlPoints.length) {
    return refused("Each control point must have a distinct name and source plan position.");
  }
  const cal = underlayCalibration(input);
  if (horizontalSpanMm(input, cal) <= 2 * toleranceMm) return refused("Control points are too close to distinguish rotation at the stated tolerance.");
  const frame = siteFrame(input.site);
  const controls = input.controlPoints.map((cp): DrawingControlResidual => {
    const actualSharedMm = modelToShared(frame, modelPoint(input, cal, cp.source));
    const horizontalMm = Math.hypot(actualSharedMm.eastWest - cp.expectedSharedMm.eastWest, actualSharedMm.northSouth - cp.expectedSharedMm.northSouth);
    const verticalMm = Math.abs(actualSharedMm.elevation - cp.expectedSharedMm.elevation);
    return { id: cp.id, actualSharedMm, horizontalMm, verticalMm, distanceMm: Math.hypot(horizontalMm, verticalMm) };
  });
  const failed = controls.filter((cp) => !(cp.distanceMm <= toleranceMm));
  return failed.length ? { ok: false, toleranceMm, controls, message: `Control points outside tolerance: ${failed.map((cp) => cp.id).join(", ")}.` } :
    { ok: true, toleranceMm, controls, message: "All control points are within tolerance. The drawing is ready for explicit acceptance." };
}

export function reviewDrawingCoordinates(receipt: DrawingIntakeReceipt, proposal: DrawingCoordinateSetup): DrawingCoordinateReview {
  if (!drawingReceiptMatches(receipt)) throw new Error("Drawing receipt does not match its stored identity.");
  return reviewPinnedCoordinates(receipt, setup.parse(proposal));
}

/** Called by a host on explicit acceptance. The caller still enforces its own authorization policy. */
export function acceptDrawingCoordinates(receipt: DrawingIntakeReceipt, proposal: DrawingCoordinateSetup, acceptedBy: string): AcceptedDrawingCoordinates {
  const normalized = setup.parse(proposal);
  const evidence = reviewDrawingCoordinates(receipt, normalized);
  if (!evidence.ok) throw new Error(evidence.message);
  const pins = { version: 1 as const, status: "accepted" as const, receiptId: receipt.id, acceptedBy: token.parse(acceptedBy), setup: normalized, evidence };
  return { ...pins, id: `drawing-setup:${sha256HexOf(canonicalJson(pins))}` };
}

const persistedSetup = z.object({
  version: z.literal(1), status: z.literal("accepted"), receiptId: token, acceptedBy: token, id: token, setup,
  evidence: z.unknown(),
}).strict();

/** Revalidates a persisted acceptance at the boundary before use; staged/rejected setups cannot project geometry. */
export function restoreDrawingCoordinates(receipt: DrawingIntakeReceipt, value: unknown): AcceptedDrawingCoordinates {
  const parsed = persistedSetup.safeParse(value);
  if (!parsed.success || parsed.data.receiptId !== receipt.id) throw new Error("Accept the alignment for this exact drawing revision before using it.");
  const verified = acceptDrawingCoordinates(receipt, parsed.data.setup, parsed.data.acceptedBy);
  if (verified.id !== parsed.data.id || canonicalJson(verified.evidence) !== canonicalJson(parsed.data.evidence)) throw new Error("The stored coordinate setup no longer matches its acceptance.");
  return verified;
}

export function normalizeDrawingFeatures(receipt: DrawingIntakeReceipt, value: AcceptedDrawingCoordinates): NormalizedDrawingFeatures {
  const accepted = restoreDrawingCoordinates(receipt, value);
  const cal = underlayCalibration(accepted.setup);
  return { receiptId: receipt.id, coordinateSetupId: accepted.id, source: receipt.source, frame: accepted.setup.frame,
    features: receipt.features.map((feature) => ({ ...feature, points: feature.points.map((p) => modelPoint(accepted.setup, cal, p)) })) };
}

type UnderlayPlan = readonly [Extract<SpaceDesignCommand, { type: "place_underlay" }>, Extract<SpaceDesignCommand, { type: "calibrate_underlay" }>];

/** Adapter to the existing model records. Keep the receipt and acceptance in the host's immutable store. */
export function planAlignedDrawingUnderlay(model: Pick<ModelState, "modelId" | "elements">, receipt: DrawingIntakeReceipt, value: AcceptedDrawingCoordinates, underlayId: string): UnderlayPlan {
  const accepted = restoreDrawingCoordinates(receipt, value), { setup: input } = accepted;
  const { modelId, levelId } = input.frame;
  if (modelId !== model.modelId || model.elements[levelId]?.kind !== "level") throw new Error("The accepted drawing setup names a different model or a missing level.");
  const currentSite = siteOf(model);
  if (canonicalJson(drawingSiteAlignment(currentSite, currentSite.crs?.verticalDatum ?? input.site.verticalDatum)) !== canonicalJson(input.site)) {
    throw new Error("The model's shared site frame changed. Review the drawing alignment again.");
  }
  const cal = underlayCalibration(input);
  const a = { x: cal.sourceOrigin.x, y: cal.sourceOrigin.y };
  const distanceFromOrigin = (p: SitePoint) => Math.hypot(p.x - a.x, p.y - a.y);
  const remote = input.controlPoints.reduce((best, cp) => distanceFromOrigin(cp.source) > distanceFromOrigin(best.source) ? cp : best);
  const b = { x: remote.source.x, y: remote.source.y };
  return [
    { type: "place_underlay", underlayId, levelId, source: { format: receipt.source.format, provider: PINNED_DRAWING_PROVIDER, ref: `${receipt.id}/${accepted.id}`,
      name: receipt.source.name, ...(receipt.source.page === null ? {} : { page: receipt.source.page }) } },
    { type: "calibrate_underlay", underlayId, modelAt: { x: cal.modelOrigin.x, y: cal.modelOrigin.y }, rotationDeg: cal.rotationDeg,
      calibration: { method: "two_points", a, b, distanceMm: distanceFromOrigin(remote.source) * cal.mmPerUnit } },
  ];
}
