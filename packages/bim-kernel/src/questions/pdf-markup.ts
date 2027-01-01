// SPDX-License-Identifier: Apache-2.0
import { canonicalJson } from "../canonical";
import type { EditBatchCommand } from "../commands";
import { documentEvidenceOf, type DocumentEvidenceAnchor } from "../graph/document-evidence";
import type { BimElement, Vec2 } from "../types";
import { isQuestion } from "./element";
import { QUESTION_LIMITS, type Question, type QuestionStatus } from "./types";

/** Each mark is a non-blocking review question. The file stays with its authorized host. */
const provider = "mutiny.pdf-markup.v1";
/** Kept beside the style. An older reader ignores it and still shows the arrow from its region. */
const pointsProvider = "mutiny.pdf-markup.points.v1";
export const PDF_MARKUP_STYLES = ["highlight", "rect", "cloud", "arrow", "leader"] as const;
export type PdfMarkupStyle = (typeof PDF_MARKUP_STYLES)[number];
/** One start and up to 19 arrowheads. They fit in one outside reference of 400 characters. */
export const PDF_MARKUP_MAX_POINTS = 20;
const POINT_STEPS = 100_000;
const MIN_SPAN = 0.001;
type PdfLocator = Extract<DocumentEvidenceAnchor["locator"], { kind: "pdf_page" }>;
export type PdfMarkupEvidence = DocumentEvidenceAnchor & { locator: Required<PdfLocator> };

export interface PdfMarkupSpec {
  readonly note: string;
  readonly style: PdfMarkupStyle;
  readonly elementIds: readonly string[];
  readonly evidence: DocumentEvidenceAnchor;
  /** An arrow's tail and tip, or a leader's text end and then each arrowhead, as page fractions. The region follows from them. */
  readonly points?: readonly Vec2[];
}
export interface PdfMarkup extends PdfMarkupSpec {
  readonly id: string;
  readonly version: number;
  readonly status: QuestionStatus;
  readonly evidence: PdfMarkupEvidence;
}

function styleOf(style: unknown): PdfMarkupStyle | undefined {
  return PDF_MARKUP_STYLES.find(known => known === style);
}

/** Whether a style is drawn from points rather than filling its region. */
export function pdfMarkupHasPoints(style: PdfMarkupStyle): style is "arrow" | "leader" {
  return style === "arrow" || style === "leader";
}

function span(values: readonly number[]): readonly [number, number] {
  const low = Math.min(...values), high = Math.max(...values);
  if (high - low >= MIN_SPAN) return [low, high];
  // A level or plumb arrow still needs a region with an area.
  const start = Math.min(1 - MIN_SPAN, Math.max(0, (low + high - MIN_SPAN) / 2));
  return [start, start + MIN_SPAN];
}

/** The page region that holds every point, never empty. */
export function pdfPointsRegion(points: readonly Vec2[]): PdfMarkupEvidence["locator"]["region"] {
  const [left, right] = span(points.map(p => p.x));
  const [top, bottom] = span(points.map(p => p.y));
  return { left, top, right, bottom };
}

/** Checked points, rounded as they are stored. Null when they cannot draw this style. */
function pointsFor(style: PdfMarkupStyle, raw: unknown): readonly Vec2[] | null {
  if (!pdfMarkupHasPoints(style) || !Array.isArray(raw)) return null;
  const points: Vec2[] = [];
  for (const point of raw as readonly Partial<Vec2>[]) {
    const x = point?.x, y = point?.y;
    if (typeof x !== "number" || typeof y !== "number" || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
    points.push({ x: Math.round(x * POINT_STEPS) / POINT_STEPS, y: Math.round(y * POINT_STEPS) / POINT_STEPS });
  }
  const [start, ...tips] = points;
  if (!start || !tips.length || tips.length > (style === "arrow" ? 1 : PDF_MARKUP_MAX_POINTS - 1)) return null;
  return tips.some(tip => tip.x === start.x && tip.y === start.y) ? null : points;
}

const writePoints = (points: readonly Vec2[]) =>
  points.map(p => `${Math.round(p.x * POINT_STEPS)},${Math.round(p.y * POINT_STEPS)}`).join(" ");

function readPoints(style: PdfMarkupStyle, ref: unknown): readonly Vec2[] | null {
  if (typeof ref !== "string" || !/^\d+,\d+( \d+,\d+)+$/.test(ref)) return null;
  return pointsFor(style, ref.split(" ").map(pair => {
    const [x, y] = pair.split(",");
    return { x: Number(x) / POINT_STEPS, y: Number(y) / POINT_STEPS };
  }));
}

function pdfRegion(raw: unknown): PdfMarkupEvidence | null {
  const anchor = documentEvidenceOf(raw);
  if (!anchor || anchor.locator.kind !== "pdf_page" || !anchor.locator.region) return null;
  return { ...anchor, locator: { ...anchor.locator, region: anchor.locator.region } };
}

/** Ignore other questions, ambiguous pins and newer tools this reader cannot edit safely. */
export function pdfMarkupOf(el: BimElement | undefined): PdfMarkup | null {
  if (!isQuestion(el) || el.type !== "question") return null;
  // Check untrusted arrays without widening the declared readonly element types.
  const refs = el.externalRefs;
  const subjects = el.anchor?.elementIds;
  if (!Array.isArray(refs) || !el.externalRefs || !Array.isArray(subjects)) return null;
  const tags = el.externalRefs.filter(r => r?.provider === provider);
  const style = tags.length === 1 ? styleOf(tags[0]?.ref) : undefined;
  if (!style || !Array.isArray(el.evidence) || el.evidence.length !== 1 ||
      !el.anchor.elementIds.length || el.anchor.elementIds.some(id => typeof id !== "string" || !id.trim())) return null;
  const evidence = pdfRegion(el.evidence[0]);
  if (!evidence) return null;
  const pins = el.externalRefs.filter(r => r?.provider === pointsProvider);
  const stored = pins.length === 1 ? readPoints(style, pins[0]?.ref) : null;
  // An older editor can move an arrow's region without its points. The region is then the newer of the two.
  const points = stored && canonicalJson(pdfPointsRegion(stored)) === canonicalJson(evidence.locator.region) ? stored : null;
  if (style === "leader" && !points) return null;
  return { id: el.id, version: el.version, status: el.status, elementIds: [...el.anchor.elementIds], note: el.text, evidence, style, ...(points ? { points } : {}) };
}

/** Send together as one normal model edit. The host still checks access and the live element anchors.
 * Units are fractions from the displayed page's top left. An arrow without points runs toward the lower right. */
export function pdfMarkupCommands(id: string, spec: PdfMarkupSpec, previous?: Question): EditBatchCommand["commands"] {
  const old = pdfMarkupOf(previous);
  if (previous && (!old || old.id !== id)) throw new Error("Choose one current PDF markup to change.");
  const style = styleOf(spec?.style);
  if (!style) throw new Error(`Choose one of these PDF markup styles: ${PDF_MARKUP_STYLES.join(", ")}.`);
  const points = spec.points === undefined ? null : pointsFor(style, spec.points);
  if (!points && (spec.points !== undefined || style === "leader"))
    throw new Error(!pdfMarkupHasPoints(style) ? `A ${style} takes a region and no points.`
      : style === "arrow" ? "Give an arrow two different points on the page: its tail, then its tip."
      : `Give a leader 2 to ${PDF_MARKUP_MAX_POINTS} points on the page: its text end, then a different point for each arrowhead.`);
  const locator = spec.evidence?.locator;
  const evidence = pdfRegion(points && locator?.kind === "pdf_page"
    ? { ...spec.evidence, locator: { ...locator, region: pdfPointsRegion(points) } } : spec.evidence);
  if (!evidence) throw new Error("Choose an exact PDF asset and digest, a one-based page and a nonempty region within it.");
  if (typeof spec.note !== "string" || !spec.note.trim() || spec.note.trim().length > QUESTION_LIMITS.text)
    throw new Error(`Enter a review note of 1 to ${QUESTION_LIMITS.text} characters.`);
  if (!Array.isArray(spec.elementIds) || !spec.elementIds.length || spec.elementIds.length > QUESTION_LIMITS.subjects ||
      spec.elementIds.some(key => typeof key !== "string" || !key.trim())) throw new Error("Select the elements this markup refers to.");
  const elementIds = [...new Set<string>(spec.elementIds)];
  const text = spec.note.trim();
  const tags = [{ provider, ref: style }, ...(points ? [{ provider: pointsProvider, ref: writePoints(points) }] : [])];
  const commands: EditBatchCommand["commands"] = [];
  if (old && previous) {
    const repin = canonicalJson(elementIds) !== canonicalJson(old.elementIds);
    const redrawn = old.style !== style || canonicalJson(old.points ?? []) !== canonicalJson(points ?? []);
    if (old.note !== text || redrawn || repin) {
      commands.push({ type: "edit_question", questionId: id, text,
        ...(repin ? { anchor: { elementIds, ...(previous.anchor.point ? { point: previous.anchor.point } : {}) } } : {}),
        ...(redrawn ? { externalRefs: [...(previous.externalRefs ?? []).filter(r => r.provider !== provider && r.provider !== pointsProvider), ...tags] } : {}),
      });
    }
    if (canonicalJson(old.evidence) === canonicalJson(evidence)) return commands;
    commands.push({ type: "attach_record_evidence", recordId: id, evidence: old.evidence, remove: true });
  } else {
    commands.push({ type: "add_question", questions: [{ questionId: id, type: "question", askOf: "internal",
      text, anchor: { elementIds }, externalRefs: tags, blocksIssue: false }] });
  }
  commands.push({ type: "attach_record_evidence", recordId: id, evidence });
  return commands;
}
