// SPDX-License-Identifier: Apache-2.0
//
// Light and dark screen checks for a Showcase sheet (permitzip/mutinybim#3447, under #3449).
//
// Pure and offline: each check reads one saved sample of the page, taken in one colour scheme at one viewport
// width, and answers `pass`, `fail` or `unknown` (#3498). Nothing here opens a browser, clicks or changes a model.
// The sample is outside data (a page script or a saved file wrote it), so it is checked once with Zod where it
// comes in.
//
// Three checks, each per scheme and width:
// - `contrast`: visible controls with text meet WCAG AA (4.5:1, or 3:1 for large text) against the colour behind
//   them. A control over an image, a translucent text colour or an unreadable colour cannot be measured, and the
//   check is then `unknown`, never `pass`.
// - `colour-source`: no inline colour outside the sheet paper skips the `--mutiny-*` variables. A small decorative
//   swatch that shows a colour the person chose for their model (a work group's colour, say) is data, not a theme
//   breach: it is named in `notRead` and left alone.
// - `paper`: the sheet paper is white and none of its drawing text is nearly white, in every scheme (paper stays
//   black on white; see `@permitzip/bim-ui` color-scheme).
//
// `unnamed controls` is not here: `checkNoUnnamedActionableControls` (fail-closed-evidence.ts) and the AX tree
// checker (check-ax-tree.ts) already cover it. Results fold into the Visual QC report with
// `mergeScreenThemeChecks`, so a check that could not read something is listed under the report's skipped checks
// instead of counting as a pass.

import {
  type VisualQcFinding,
  type VisualQcRequestedCheck,
  type VisualQcRunSnapshot,
} from "@permitzip/bim-editor/editor/qc/visual-qc-coverage";
import { contrastRatio } from "@permitzip/bim-ui";
import { z } from "zod";

// ---------------------------------------------------------------------------
// 1. The sample a page script returns, checked where it comes in
// ---------------------------------------------------------------------------

export type Rgb = readonly [number, number, number];

const channel = z.number().min(0).max(255);
const rgbSchema: z.ZodType<Rgb> = z.tuple([channel, channel, channel]);
const alphaSchema = z.number().min(0).max(1);

export type ScreenBackground =
  | { readonly state: "known"; readonly rgb: Rgb }
  | { readonly state: "unknown"; readonly why: string };

const backgroundSchema: z.ZodType<ScreenBackground> = z.union([
  z.looseObject({ state: z.literal("known"), rgb: rgbSchema }),
  z.looseObject({ state: z.literal("unknown"), why: z.string().min(1) }),
]);

/** A visible control with text, outside the sheet paper. */
export interface ScreenControlSample {
  /** The control's own `data-testid`, or the nearest one around it, so a finding can be found again. */
  readonly testid: string | null;
  readonly tag: string;
  /** Computed text colour, or null when it could not be read. */
  readonly fg: Rgb | null;
  readonly fgAlpha: number | null;
  /** The colour behind the text, composited up to the first opaque layer. */
  readonly bg: ScreenBackground;
  readonly fontSizePx: number;
  readonly fontWeight: number;
}

const controlSchema: z.ZodType<ScreenControlSample> = z.looseObject({
  testid: z.string().nullable(),
  tag: z.string().min(1),
  fg: rgbSchema.nullable(),
  fgAlpha: alphaSchema.nullable(),
  bg: backgroundSchema,
  fontSizePx: z.number().nonnegative(),
  fontWeight: z.number().nonnegative(),
});

/** The element an inline colour sits on. Without it an inline colour is never taken for a data swatch. */
export interface InlineColourElement {
  readonly ariaHidden: boolean;
  readonly hasText: boolean;
  readonly widthPx: number;
  readonly heightPx: number;
  /** Every property on this element that holds a literal colour. */
  readonly props: readonly string[];
}

/** One inline style property, or SVG `fill`/`stroke` attribute, outside the paper that holds a literal colour. */
export interface InlineColourSample {
  readonly testid: string | null;
  readonly tag: string;
  readonly prop: string;
  readonly element?: InlineColourElement;
}

const inlineColourSchema: z.ZodType<InlineColourSample> = z.looseObject({
  testid: z.string().nullable(),
  tag: z.string().min(1),
  prop: z.string().min(1),
  element: z
    .looseObject({
      ariaHidden: z.boolean(),
      hasText: z.boolean(),
      widthPx: z.number().nonnegative(),
      heightPx: z.number().nonnegative(),
      props: z.array(z.string()),
    })
    .optional(),
});

/** One drawing text on the paper: its computed fill, or null when unreadable. */
export interface PaperTextSample {
  readonly fill: Rgb | null;
  readonly alpha: number | null;
}

export type PaperSample =
  | { readonly state: "absent" }
  | {
      readonly state: "known";
      readonly bg: Rgb | null;
      readonly bgAlpha: number | null;
      readonly texts: readonly PaperTextSample[];
      readonly textsCapped: boolean;
    };

const paperSchema: z.ZodType<PaperSample> = z.union([
  z.looseObject({ state: z.literal("absent") }),
  z.looseObject({
    state: z.literal("known"),
    bg: rgbSchema.nullable(),
    bgAlpha: alphaSchema.nullable(),
    texts: z.array(z.looseObject({ fill: rgbSchema.nullable(), alpha: alphaSchema.nullable() })),
    textsCapped: z.boolean(),
  }),
]);

/** What one look at the page, in one scheme and at one width, saw. */
export interface ScreenThemeSample {
  /** The scheme the browser was asked to prefer: `light` or `dark`. */
  readonly theme: string;
  readonly viewportWidthPx: number;
  readonly controls: readonly ScreenControlSample[];
  readonly controlsCapped: boolean;
  readonly inline: readonly InlineColourSample[];
  readonly styledCapped: boolean;
  readonly paper: PaperSample;
}

export const screenThemeSampleSchema: z.ZodType<ScreenThemeSample> = z.looseObject({
  theme: z.string().min(1),
  viewportWidthPx: z.number().int().positive(),
  controls: z.array(controlSchema),
  controlsCapped: z.boolean(),
  inline: z.array(inlineColourSchema),
  styledCapped: z.boolean(),
  paper: paperSchema,
});

/** Check a sample once, where it comes in. The error names what was wrong and where it came from. */
export function parseScreenThemeSample(
  input: unknown,
  source: string,
): { readonly ok: true; readonly sample: ScreenThemeSample } | { readonly ok: false; readonly error: string } {
  const parsed = screenThemeSampleSchema.safeParse(input);
  if (parsed.success) return { ok: true, sample: parsed.data };
  const issue = parsed.error.issues[0];
  const where = issue && issue.path.length > 0 ? issue.path.join(".") : "(root)";
  return { ok: false, error: `The screen sample from ${source} is not valid at ${where}: ${issue?.message ?? "unknown problem"}.` };
}

// ---------------------------------------------------------------------------
// 2. The checks
// ---------------------------------------------------------------------------

export const SCREEN_THEME_CHECK_KINDS = ["contrast", "colour-source", "paper"] as const;
export type ScreenThemeCheckKind = (typeof SCREEN_THEME_CHECK_KINDS)[number];

export type ScreenThemeOutcome = "pass" | "fail" | "unknown";

export interface ScreenThemeFinding {
  readonly testid: string | null;
  readonly detail: string;
}

export interface ScreenThemeCheckResult {
  readonly kind: ScreenThemeCheckKind;
  readonly theme: string;
  readonly viewportWidthPx: number;
  readonly outcome: ScreenThemeOutcome;
  readonly summary: string;
  readonly findings: readonly ScreenThemeFinding[];
  /** What this check could not read or left alone, in plain words. */
  readonly notRead?: string;
}

/** At most this many findings per check; the summary still counts them all. */
export const MAX_SCREEN_THEME_FINDINGS = 50;

const toHex = (rgb: Rgb) =>
  `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** WCAG 2.1 contrast of two colours, through the shared `@permitzip/bim-ui` measure. */
export function rgbContrastRatio(a: Rgb, b: Rgb): number {
  const ratio = contrastRatio(toHex(a), toHex(b));
  if (ratio === null) throw new Error(`Cannot measure contrast of rgb(${a.join(", ")}) and rgb(${b.join(", ")}).`);
  return ratio;
}

/** WCAG 2.1 AA, 1.4.3: 4.5:1, or 3:1 for large text (24 px, or 18.66 px bold). */
export function requiredTextContrast(fontSizePx: number, fontWeight: number): number {
  return fontSizePx >= 24 || (fontSizePx >= 18.66 && fontWeight >= 700) ? 3 : 4.5;
}

const OPAQUE = 0.999;

const base = (kind: ScreenThemeCheckKind, sample: ScreenThemeSample) => ({
  kind,
  theme: sample.theme,
  viewportWidthPx: sample.viewportWidthPx,
});

const withNotRead = (parts: readonly string[]) => {
  const text = parts.filter(Boolean).join("; ");
  return text ? { notRead: text } : {};
};

export function checkControlContrast(sample: ScreenThemeSample): ScreenThemeCheckResult {
  const findings: ScreenThemeFinding[] = [];
  let unmeasured = 0;
  for (const control of sample.controls) {
    if (!control.fg || control.fgAlpha === null || control.fgAlpha < OPAQUE || control.bg.state !== "known") {
      unmeasured += 1;
      continue;
    }
    const ratio = rgbContrastRatio(control.fg, control.bg.rgb);
    const need = requiredTextContrast(control.fontSizePx, control.fontWeight);
    if (ratio < need) {
      findings.push({ testid: control.testid, detail: `${control.tag} text contrast ${ratio.toFixed(2)}:1, needs ${need}:1` });
    }
  }
  const notRead = [
    unmeasured ? `${unmeasured} control(s) over an image, a translucent text colour or an unreadable colour` : "",
    sample.controlsCapped ? "the control list was capped" : "",
  ];
  const total = sample.controls.length;
  if (findings.length > 0) {
    return {
      ...base("contrast", sample),
      outcome: "fail",
      summary: `${findings.length} of ${total} visible controls are below the contrast they need`,
      findings: findings.slice(0, MAX_SCREEN_THEME_FINDINGS),
      ...withNotRead(notRead),
    };
  }
  if (total === 0) {
    return { ...base("contrast", sample), outcome: "unknown", summary: "no visible control with text was found", findings: [], notRead: "nothing to measure" };
  }
  if (unmeasured > 0 || sample.controlsCapped) {
    return {
      ...base("contrast", sample),
      outcome: "unknown",
      summary: `the ${total - unmeasured} controls measured pass; some could not be measured`,
      findings: [],
      ...withNotRead(notRead),
    };
  }
  return { ...base("contrast", sample), outcome: "pass", summary: `all ${total} visible controls with text meet WCAG AA contrast`, findings: [] };
}

/** The largest a data swatch may be, in CSS pixels, each way. */
export const DATA_SWATCH_MAX_PX = 24;
const BACKGROUND_PROPS = new Set(["background", "background-color"]);

/**
 * A decorative data swatch: a small dot or chip, hidden from assistive tech and holding no text, whose only literal
 * colour is its background. It shows a colour from the model, not a theme colour. Anything else is still a finding.
 */
export function isDataSwatch(item: InlineColourSample): boolean {
  const el = item.element;
  return (
    !!el &&
    el.ariaHidden &&
    !el.hasText &&
    el.widthPx <= DATA_SWATCH_MAX_PX &&
    el.heightPx <= DATA_SWATCH_MAX_PX &&
    el.props.length > 0 &&
    el.props.every((prop) => BACKGROUND_PROPS.has(prop))
  );
}

export function checkColourSource(sample: ScreenThemeSample): ScreenThemeCheckResult {
  const swatches = sample.inline.filter(isDataSwatch);
  const findings = sample.inline
    .filter((item) => !isDataSwatch(item))
    .map((item) => ({ testid: item.testid, detail: `${item.tag} sets ${item.prop} to a colour that is not a --mutiny-* variable` }));
  const named = [...new Set(swatches.map((item) => `${item.testid ?? "(no testid)"} ${item.tag} ${item.prop}`))];
  const more = named.length > MAX_SCREEN_THEME_FINDINGS ? `, and ${named.length - MAX_SCREEN_THEME_FINDINGS} more` : "";
  const dataColours = named.length ? `data colour (not checked): ${named.slice(0, MAX_SCREEN_THEME_FINDINGS).join(", ")}${more}` : "";
  const capped = sample.styledCapped ? "the styled-element list was capped" : "";
  if (findings.length > 0) {
    return {
      ...base("colour-source", sample),
      outcome: "fail",
      summary: `${findings.length} inline colour(s) outside the sheet paper do not come from a --mutiny-* variable`,
      findings: findings.slice(0, MAX_SCREEN_THEME_FINDINGS),
      ...withNotRead([capped, dataColours]),
    };
  }
  if (sample.styledCapped) {
    return {
      ...base("colour-source", sample),
      outcome: "unknown",
      summary: "the styled-element list was capped, so absence cannot be shown",
      findings: [],
      ...withNotRead([capped, dataColours]),
    };
  }
  const left = named.length ? `; ${named.length} data colour swatch(es) were not checked` : "";
  return {
    ...base("colour-source", sample),
    outcome: "pass",
    summary: `no inline colour outside the sheet paper bypasses the --mutiny-* variables${left}`,
    findings: [],
    ...withNotRead([dataColours]),
  };
}

const WHITE: Rgb = [255, 255, 255];
/** Drawing text closer to white than this contrast ratio is "nearly white" on the paper. */
export const NEAR_WHITE_CONTRAST = 1.5;
/** Text fainter than this alpha is not drawn text at all. */
const VISIBLE_ALPHA = 0.05;

export function checkPaperBlackOnWhite(sample: ScreenThemeSample): ScreenThemeCheckResult {
  const paper = sample.paper;
  if (paper.state !== "known") {
    return { ...base("paper", sample), outcome: "unknown", summary: "no sheet paper was on the page", findings: [], notRead: "the sheet paper element was not found" };
  }
  if (!paper.bg || paper.bgAlpha === null) {
    return { ...base("paper", sample), outcome: "unknown", summary: "the paper colour could not be read", findings: [], notRead: "paper background" };
  }
  let nearWhite = 0;
  let unreadable = 0;
  for (const text of paper.texts) {
    if (!text.fill || text.alpha === null) {
      unreadable += 1;
      continue;
    }
    if (text.alpha > VISIBLE_ALPHA && rgbContrastRatio(text.fill, WHITE) < NEAR_WHITE_CONTRAST) nearWhite += 1;
  }
  const findings: ScreenThemeFinding[] = [];
  const white = paper.bg.every((v) => v === 255) && paper.bgAlpha >= OPAQUE;
  if (!white) findings.push({ testid: "drawing-paper", detail: `the paper is rgb(${paper.bg.join(", ")}), not white` });
  if (nearWhite > 0) findings.push({ testid: "drawing-paper", detail: `${nearWhite} drawing text(s) are nearly white on the paper` });
  if (findings.length > 0) {
    return { ...base("paper", sample), outcome: "fail", summary: "the sheet paper is not black on white", findings };
  }
  if (paper.texts.length === 0 || unreadable > 0 || paper.textsCapped) {
    return {
      ...base("paper", sample),
      outcome: "unknown",
      summary: "the paper is white; some drawing text could not be read",
      findings: [],
      ...withNotRead([
        paper.texts.length === 0 ? "no drawing text was found" : "",
        unreadable ? `${unreadable} unreadable text colour(s)` : "",
        paper.textsCapped ? "the text list was capped" : "",
      ]),
    };
  }
  return {
    ...base("paper", sample),
    outcome: "pass",
    summary: `the paper is white and none of its ${paper.texts.length} texts are nearly white`,
    findings: [],
  };
}

/** All three checks on one sample, in a fixed order. */
export function runScreenThemeChecks(sample: ScreenThemeSample): readonly ScreenThemeCheckResult[] {
  return [checkControlContrast(sample), checkColourSource(sample), checkPaperBlackOnWhite(sample)];
}

// ---------------------------------------------------------------------------
// 3. Into the Visual QC report
// ---------------------------------------------------------------------------

const CHECK_LABELS: Readonly<Record<ScreenThemeCheckKind, string>> = {
  contrast: "contrast",
  "colour-source": "colours come from --mutiny-* variables",
  paper: "sheet paper is black on white",
};

/**
 * The Visual QC check id for a kind, scheme and width. `contrast-<theme>-<width>` matches the ids
 * `buildDefaultShowcaseRequestedChecks` already requests, so a run fills those in instead of adding twins.
 */
export function screenThemeCheckId(kind: ScreenThemeCheckKind, theme: string, viewportWidthPx: number): string {
  return `${kind}-${theme}-${viewportWidthPx}`;
}

/** One result as a Visual QC requested check and its findings. `unknown` becomes a check that did not run. */
export function toVisualQcEntries(result: ScreenThemeCheckResult): {
  readonly check: VisualQcRequestedCheck;
  readonly findings: readonly VisualQcFinding[];
} {
  const id = screenThemeCheckId(result.kind, result.theme, result.viewportWidthPx);
  const label = CHECK_LABELS[result.kind];
  const common = { id, label, kind: "visual", requiresScreenshot: true, theme: result.theme, viewportWidthPx: result.viewportWidthPx };
  if (result.outcome === "unknown") {
    const why = result.notRead ? `${result.summary} (${result.notRead})` : result.summary;
    return { check: { ...common, ran: false, skipReason: `${label} not checked: ${why}` }, findings: [] };
  }
  const findings = result.findings.map((finding, index) => ({
    id: `${id}-${index + 1}`,
    checkId: id,
    severity: "error",
    message: finding.testid ? `${finding.detail} (${finding.testid})` : finding.detail,
  }));
  return { check: { ...common, ran: true }, findings };
}

/**
 * A new Visual QC snapshot with these results folded in: each result's check replaces a requested check with the
 * same id (or is added), and its findings are added. The input snapshot is not changed.
 */
export function mergeScreenThemeChecks(
  snapshot: VisualQcRunSnapshot,
  results: readonly ScreenThemeCheckResult[],
): VisualQcRunSnapshot {
  const entries = results.map(toVisualQcEntries);
  const replaced = new Map(entries.map(({ check }) => [check.id, check]));
  const kept = (snapshot.requestedChecks ?? []).map((check) => replaced.get(check.id) ?? check);
  const existing = new Set(kept.map((check) => check.id));
  const added = entries.map(({ check }) => check).filter((check) => !existing.has(check.id));
  const newIds = new Set(replaced.keys());
  const findings = [
    ...(snapshot.findings ?? []).filter((finding) => !newIds.has(finding.checkId)),
    ...entries.flatMap(({ findings: f }) => f),
  ];
  return { ...snapshot, requestedChecks: [...kept, ...added], findings };
}
