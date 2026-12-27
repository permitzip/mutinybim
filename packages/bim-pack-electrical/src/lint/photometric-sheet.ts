import { buildSheetSceneFor, elementsOfKind, evaluateFormSchedule, resolveViewProps, sheetViewports, type BimElement, type ModelState, type Sheet, type ViewElement } from "@permitzip/bim-kernel";
import { clip, emitNotChecked, type RuleContext, type RuleDef } from "@permitzip/bim-lint";

/**
 * A lighting sheet as a deliverable (#2389): a plan with normal photometrics
 * on must draw its grid on the sheet, and the same sheet must carry a
 * photometric summary schedule with rows. Viewports off the paper or on top
 * of each other stay with `viewport-off-sheet`; the lighting levels
 * themselves stay with `photometrics-normal-illuminance`.
 *
 * Only sheets that place a floor or ceiling plan with normal photometrics
 * pay for this: the sheet is drawn once as printed and once more per such
 * plan with that plan's overlay switched off.
 */

export const PHOTOMETRIC_SHEET_RULE_ID = "photometric-sheet-incomplete";

const WHOLE_MODEL = `${PHOTOMETRIC_SHEET_RULE_ID} draws the sheet, so it needs the whole model. Set reads.all to true, without a level or zone.`;

/** One plan with normal photometrics on a sheet: did its overlay add anything to the print? */
export interface PhotometricSheetPlan {
  /** False when the overlay adds nothing to the print but its status badge: no grid value, contour or highlight reaches the view. */
  readonly viewportId: string;
  readonly viewId: string;
  readonly name: string;
  readonly overlayDrawn: boolean;
}

/** One photometric summary schedule on the sheet, with the rows it prints. */
export interface PhotometricSheetSummary {
  readonly viewportId: string;
  readonly viewId: string;
  readonly name: string;
  readonly rows: number;
  readonly problem: string | null;
}

/** What a lighting sheet prints. Null for a sheet with no plan showing normal photometrics. */
export interface PhotometricSheetReport {
  readonly sheetId: string;
  readonly number: string;
  readonly plans: readonly PhotometricSheetPlan[];
  readonly summaries: readonly PhotometricSheetSummary[];
}

function isPlan(view: ViewElement): boolean {
  return view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
}

function normalPhotometrics(model: ModelState, view: ViewElement) {
  if (!isPlan(view)) return null;
  const props = resolveViewProps(model.elements, view).props;
  const lighting = (props as { photometrics?: { photometricsMode?: string } }).photometrics;
  return lighting?.photometricsMode === "normal" ? { props, lighting } : null;
}

function photometricSummary(model: ModelState, view: ViewElement) {
  if (view.viewType !== "schedule") return null;
  const def = resolveViewProps(model.elements, view).props.formSchedule;
  return def?.kind === "photometric_summary" ? def : null;
}

/** Live viewports on `sheet` whose plan prints normal photometrics. */
function lightingPlans(model: ModelState, sheet: Sheet) {
  return sheetViewports(model, sheet).filter((row) => !row.viewport.deleted && normalPhotometrics(model, row.view));
}

/** True when the sheet places at least one plan with normal photometrics. */
export function isLightingSheet(model: ModelState, el: BimElement): el is Sheet {
  return el.kind === "sheet" && !el.deleted && lightingPlans(model, el).length > 0;
}

// A sheet can hold a live block that reads lighting sheets (the Showcase does
// on E-209). Drawing a sheet inside that read would ask the block again.
let drawing = false;

/** Draw `sheet` as printed and once per lighting plan with that plan's overlay off; read each summary schedule it places. */
export function photometricSheetReport(model: ModelState, sheet: Sheet): PhotometricSheetReport | null {
  const found = lightingPlans(model, sheet);
  if (found.length === 0) return null;
  if (drawing) throw new Error("A lighting sheet check can't draw a sheet while it is already drawing one");
  drawing = true;
  try {
    const opts = { projectName: model.modelId || "Building Model", includeMarkups: false };
    const printed = buildSheetSceneFor(model, sheet.id, opts).primitives;
    const plans = found.map(({ viewport, view }): PhotometricSheetPlan => {
      const resolved = normalPhotometrics(model, view);
      if (!resolved) throw new Error(`${view.name} lost its normal photometrics while the sheet was drawn`);
      // Detached copy: the same resolved plan with only its overlay switched off. Nothing is written to the model.
      const off = { ...view, props: { ...resolved.props, viewTemplateId: undefined, photometrics: { ...resolved.lighting, photometricsMode: "off" } } } as ViewElement;
      const control = buildSheetSceneFor({ ...model, elements: { ...model.elements, [view.id]: off } }, sheet.id, opts).primitives;
      return { viewportId: viewport.id, viewId: view.id, name: view.name, overlayDrawn: overlayInk(printed, control).length > 0 };
    });
    const summaries = sheetViewports(model, sheet).flatMap(({ viewport, view }): PhotometricSheetSummary[] => {
      const def = viewport.deleted ? null : photometricSummary(model, view);
      if (!def) return [];
      const form = evaluateFormSchedule(model, def);
      return [{ viewportId: viewport.id, viewId: view.id, name: view.name, rows: form.grid.rows.length, problem: form.problem }];
    });
    return { sheetId: sheet.id, number: sheet.number, plans, summaries };
  } finally {
    drawing = false;
  }
}

type Ink = ReturnType<typeof buildSheetSceneFor>["primitives"];

/**
 * What the printed sheet has that the control (overlay off) lacks, without
 * the overlay's status badge: a framed box at the top of the view that says
 * PASS, FAIL or NOT CHECKED even when no grid value or contour reaches the
 * view. Everything inside a framed box the overlay added belongs to it.
 */
export function overlayInk(printed: Ink, control: Ink): Ink {
  const left = new Map<string, number>();
  for (const p of control) {
    const key = JSON.stringify(p);
    left.set(key, (left.get(key) ?? 0) + 1);
  }
  const added = printed.filter((p) => {
    const key = JSON.stringify(p);
    const n = left.get(key) ?? 0;
    if (n > 0) left.set(key, n - 1);
    return n === 0;
  });
  const badges = added.flatMap((p) => (p.kind === "rect" ? [{ x0: p.at.x, y0: p.at.y, x1: p.at.x + p.size.x, y1: p.at.y + p.size.y }] : []));
  const inside = (x: number, y: number) => badges.some((b) => x >= b.x0 - 0.01 && x <= b.x1 + 0.01 && y >= b.y0 - 0.01 && y <= b.y1 + 0.01);
  return added.filter((p) => {
    if (p.kind === "rect") return false;
    if (p.kind === "text") return !inside(p.at.x, p.at.y);
    if (p.kind === "fill") return !p.points.every((q) => inside(q.x, q.y));
    return true;
  });
}

/** Every live sheet that places a plan with normal photometrics, by sheet number. */
export function lightingSheets(model: ModelState): readonly Sheet[] {
  return [...elementsOfKind(model.elements, "sheet")].filter((s) => isLightingSheet(model, s))
    .sort((a, b) => a.number.localeCompare(b.number, "en", { numeric: true }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** One thing a lighting sheet misses, in the words the finding prints. */
export interface PhotometricSheetIssue {
  readonly elementIds: readonly string[];
  readonly message: string;
  readonly hint: string;
}

/** What `photometric-sheet-incomplete` reports for one sheet: the rule and the Showcase block share these words. */
export function photometricSheetIssues(report: PhotometricSheetReport, sheetLabel: string): PhotometricSheetIssue[] {
  const label = clip(sheetLabel, 40);
  const out: PhotometricSheetIssue[] = [];
  for (const plan of report.plans) {
    if (plan.overlayDrawn) continue;
    out.push({ elementIds: [report.sheetId, plan.viewportId, plan.viewId], message: clip(`Sheet ${label}: ${plan.name} has normal photometrics on, but its overlay draws nothing on the sheet`),
      hint: "check the plan's level and crop reach lit rooms (electrical.enablePhotometricOverlay)" });
  }
  if (report.summaries.length === 0) {
    out.push({ elementIds: [report.sheetId, ...report.plans.map((p) => p.viewportId)], message: clip(`Sheet ${label} shows normal photometrics but no photometric summary schedule`),
      hint: "place a photometric summary schedule on the same sheet" });
  }
  for (const s of report.summaries) {
    if (s.rows > 0 && !s.problem) continue;
    out.push({ elementIds: [report.sheetId, s.viewportId, s.viewId], message: clip(`Sheet ${label}: photometric summary ${s.name} has no rows${s.problem ? ` (${s.problem})` : ""}`),
      hint: "bring the lit rooms or spaces into the schedule's scope" });
  }
  return out;
}

const noAt = { level: "", x_ft: 0, y_ft: 0, z_ft: 0 };

export const photometricSheetRule: RuleDef = {
  id: PHOTOMETRIC_SHEET_RULE_ID,
  version: 1,
  pack: "electrical",
  severity: "warning",
  title: "A lighting sheet's normal photometrics overlay draws nothing, or the sheet has no photometric summary schedule with rows",
  scope: "document",
  kinds: ["sheet"],
  rank: 930,
  documentTarget: (model, el) => isLightingSheet(model, el),
  partialModelReadIssue: () => WHOLE_MODEL,
  available: (a) => (a.partial ? WHOLE_MODEL : null),
  run(ctx: RuleContext, el: BimElement) {
    if (el.kind !== "sheet" || el.deleted) return;
    let report: PhotometricSheetReport | null;
    try {
      report = photometricSheetReport(ctx.model, el);
    } catch (err) {
      console.error("[bim-lint] a lighting sheet could not be drawn", { sheetId: el.id, err });
      emitNotChecked(ctx, PHOTOMETRIC_SHEET_RULE_ID, el.id, `Sheet ${clip(el.number || el.id, 60)} not checked as a lighting sheet`, err);
      return;
    }
    if (!report) return;
    for (const issue of photometricSheetIssues(report, el.number || el.title || el.id)) {
      ctx.emit({ rule: PHOTOMETRIC_SHEET_RULE_ID, severity: "warning", elementIds: issue.elementIds, at: noAt, message: issue.message, fix: { tool: "bim_run_script", hint: issue.hint } });
    }
  },
};
