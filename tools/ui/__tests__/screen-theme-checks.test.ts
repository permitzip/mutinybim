/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildVisualQcReport,
  hasUnknownCoverage,
  hasVisualQcFindings,
  parseVisualQcSnapshot,
  type VisualQcRunSnapshot,
} from "@permitzip/bim-editor/editor/qc/visual-qc-coverage";
import {
  checkColourSource,
  checkControlContrast,
  checkPaperBlackOnWhite,
  isDataSwatch,
  mergeScreenThemeChecks,
  parseScreenThemeSample,
  requiredTextContrast,
  rgbContrastRatio,
  runScreenThemeChecks,
  screenThemeCheckId,
  toVisualQcEntries,
  type InlineColourSample,
  type ScreenControlSample,
  type ScreenThemeSample,
} from "../screen-theme-checks";

const INK: [number, number, number] = [17, 24, 39];
const PANEL: [number, number, number] = [255, 255, 255];
const DARK_PANEL: [number, number, number] = [24, 24, 27];
const LIGHT_TEXT: [number, number, number] = [244, 244, 245];

const control = (over: Partial<ScreenControlSample> = {}): ScreenControlSample => ({
  testid: "ribbon-save",
  tag: "button",
  fg: INK,
  fgAlpha: 1,
  bg: { state: "known", rgb: PANEL },
  fontSizePx: 13,
  fontWeight: 400,
  ...over,
});

const sample = (over: Partial<ScreenThemeSample> = {}): ScreenThemeSample => ({
  theme: "light",
  viewportWidthPx: 1440,
  controls: [control(), control({ testid: "ribbon-open" })],
  controlsCapped: false,
  inline: [],
  styledCapped: false,
  paper: { state: "known", bg: [255, 255, 255], bgAlpha: 1, texts: [{ fill: [0, 0, 0], alpha: 1 }], textsCapped: false },
  ...over,
});

const swatch = (over: Partial<InlineColourSample> = {}): InlineColourSample => ({
  testid: "work-group-picker",
  tag: "span",
  prop: "background-color",
  element: { ariaHidden: true, hasText: false, widthPx: 10, heightPx: 10, props: ["background-color"] },
  ...over,
});

describe("parseScreenThemeSample", () => {
  it("accepts a well-formed sample and keeps fields it does not know", () => {
    const parsed = parseScreenThemeSample({ ...sample(), toolbarId: "ribbon-commands" }, "a test sample");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect((parsed.sample as unknown as { toolbarId: string }).toolbarId).toBe("ribbon-commands");
  });

  it("refuses a bad colour and says where and from what", () => {
    const bad = { ...sample(), controls: [{ ...control(), fg: [300, 0, 0] }] };
    const parsed = parseScreenThemeSample(bad, "page script reply");
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("page script reply");
      expect(parsed.error).toContain("controls.0.fg");
    }
  });

  it("refuses a sample with no paper state rather than treating it as absent", () => {
    const { paper: _paper, ...rest } = sample();
    expect(parseScreenThemeSample(rest, "x").ok).toBe(false);
  });
});

describe("contrast", () => {
  it("measures with the shared bim-ui contrast ratio", () => {
    expect(rgbContrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(rgbContrastRatio([255, 255, 255], [255, 255, 255])).toBeCloseTo(1, 5);
  });

  it("asks 4.5:1 of body text and 3:1 of large text", () => {
    expect(requiredTextContrast(13, 400)).toBe(4.5);
    expect(requiredTextContrast(24, 400)).toBe(3);
    expect(requiredTextContrast(19, 700)).toBe(3);
    expect(requiredTextContrast(19, 400)).toBe(4.5);
  });

  it("passes readable controls in light and in dark", () => {
    expect(checkControlContrast(sample()).outcome).toBe("pass");
    const dark = sample({ theme: "dark", controls: [control({ fg: LIGHT_TEXT, bg: { state: "known", rgb: DARK_PANEL } })] });
    expect(checkControlContrast(dark).outcome).toBe("pass");
  });

  it("fails light text left on a light panel in dark mode, and names the control", () => {
    const result = checkControlContrast(sample({ theme: "dark", controls: [control({ fg: LIGHT_TEXT, bg: { state: "known", rgb: PANEL } })] }));
    expect(result.outcome).toBe("fail");
    expect(result.findings[0]?.testid).toBe("ribbon-save");
    expect(result.findings[0]?.detail).toMatch(/needs 4\.5:1/);
  });

  it("is unknown, never pass, when a control sits over an image or has translucent text", () => {
    const overImage = checkControlContrast(sample({ controls: [control(), control({ bg: { state: "unknown", why: "background image" } })] }));
    expect(overImage.outcome).toBe("unknown");
    expect(overImage.notRead).toMatch(/1 control/);
    expect(checkControlContrast(sample({ controls: [control({ fgAlpha: 0.6 })] })).outcome).toBe("unknown");
    expect(checkControlContrast(sample({ controls: [control({ fg: null, fgAlpha: null })] })).outcome).toBe("unknown");
  });

  it("is unknown when nothing was measured or the list was capped", () => {
    expect(checkControlContrast(sample({ controls: [] })).outcome).toBe("unknown");
    expect(checkControlContrast(sample({ controlsCapped: true })).outcome).toBe("unknown");
  });
});

describe("colour source", () => {
  it("passes when every inline colour comes from a variable (none are listed)", () => {
    expect(checkColourSource(sample()).outcome).toBe("pass");
  });

  it("fails a literal colour on a control", () => {
    const result = checkColourSource(sample({ inline: [{ testid: "inspector-title", tag: "div", prop: "color", element: { ariaHidden: false, hasText: true, widthPx: 200, heightPx: 20, props: ["color"] } }] }));
    expect(result.outcome).toBe("fail");
    expect(result.findings[0]?.detail).toContain("--mutiny-*");
  });

  it("leaves a small hidden data swatch alone but names it", () => {
    const result = checkColourSource(sample({ inline: [swatch()] }));
    expect(result.outcome).toBe("pass");
    expect(result.notRead).toContain("work-group-picker span background-color");
  });

  it("does not take a swatch with text, a large chip, a visible chip or a text colour for data", () => {
    expect(isDataSwatch(swatch())).toBe(true);
    expect(isDataSwatch(swatch({ element: { ariaHidden: true, hasText: true, widthPx: 10, heightPx: 10, props: ["background-color"] } }))).toBe(false);
    expect(isDataSwatch(swatch({ element: { ariaHidden: true, hasText: false, widthPx: 80, heightPx: 10, props: ["background-color"] } }))).toBe(false);
    expect(isDataSwatch(swatch({ element: { ariaHidden: false, hasText: false, widthPx: 10, heightPx: 10, props: ["background-color"] } }))).toBe(false);
    expect(isDataSwatch(swatch({ prop: "color", element: { ariaHidden: true, hasText: false, widthPx: 10, heightPx: 10, props: ["background-color", "color"] } }))).toBe(false);
    const { element: _element, ...noElement } = swatch();
    expect(isDataSwatch(noElement)).toBe(false);
  });

  it("is unknown when the styled-element list was capped", () => {
    expect(checkColourSource(sample({ styledCapped: true })).outcome).toBe("unknown");
  });
});

describe("paper black on white", () => {
  it("passes white paper with dark text", () => {
    expect(checkPaperBlackOnWhite(sample()).outcome).toBe("pass");
  });

  it("fails paper that follows the dark scheme", () => {
    const result = checkPaperBlackOnWhite(sample({ theme: "dark", paper: { state: "known", bg: [24, 24, 27], bgAlpha: 1, texts: [{ fill: [0, 0, 0], alpha: 1 }], textsCapped: false } }));
    expect(result.outcome).toBe("fail");
    expect(result.findings[0]?.detail).toContain("not white");
  });

  it("fails nearly white drawing text on the paper", () => {
    const result = checkPaperBlackOnWhite(sample({ paper: { state: "known", bg: [255, 255, 255], bgAlpha: 1, texts: [{ fill: [0, 0, 0], alpha: 1 }, { fill: [250, 250, 250], alpha: 1 }], textsCapped: false } }));
    expect(result.outcome).toBe("fail");
    expect(result.findings[0]?.detail).toContain("1 drawing text");
  });

  it("is unknown with no paper, an unreadable paper colour, unreadable text or no text", () => {
    expect(checkPaperBlackOnWhite(sample({ paper: { state: "absent" } })).outcome).toBe("unknown");
    expect(checkPaperBlackOnWhite(sample({ paper: { state: "known", bg: null, bgAlpha: null, texts: [], textsCapped: false } })).outcome).toBe("unknown");
    expect(checkPaperBlackOnWhite(sample({ paper: { state: "known", bg: [255, 255, 255], bgAlpha: 1, texts: [{ fill: null, alpha: null }], textsCapped: false } })).outcome).toBe("unknown");
    expect(checkPaperBlackOnWhite(sample({ paper: { state: "known", bg: [255, 255, 255], bgAlpha: 1, texts: [], textsCapped: false } })).outcome).toBe("unknown");
  });
});

describe("into the Visual QC report", () => {
  const fixture = path.resolve(__dirname, "../../../packages/bim-editor/__tests__/fixtures/showcase-visual-qc-coverage.json");
  const loadSnapshot = (): VisualQcRunSnapshot => {
    const parsed = parseVisualQcSnapshot(JSON.parse(readFileSync(fixture, "utf8")), "the coverage fixture");
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.snapshot;
  };

  it("uses the contrast ids the Showcase collector already requests", () => {
    expect(screenThemeCheckId("contrast", "dark", 1024)).toBe("contrast-dark-1024");
    expect(loadSnapshot().requestedChecks?.map((c) => c.id)).toContain("contrast-dark-1024");
  });

  it("fills in the requested contrast check instead of adding a twin, and adds the other two", () => {
    const snapshot = loadSnapshot();
    const merged = mergeScreenThemeChecks(snapshot, runScreenThemeChecks(sample({ theme: "dark", viewportWidthPx: 1024, controls: [control({ fg: LIGHT_TEXT, bg: { state: "known", rgb: DARK_PANEL } })] })));
    const ids = merged.requestedChecks?.map((c) => c.id) ?? [];
    expect(ids.filter((id) => id === "contrast-dark-1024")).toHaveLength(1);
    expect(ids).toEqual(expect.arrayContaining(["colour-source-dark-1024", "paper-dark-1024"]));
    expect(merged.requestedChecks?.find((c) => c.id === "contrast-dark-1024")?.ran).toBe(true);
    expect(snapshot.requestedChecks?.find((c) => c.id === "colour-source-dark-1024")).toBeUndefined();
  });

  it("puts failures in findings and lists unknowns as not checked, never as passes", () => {
    const results = runScreenThemeChecks(sample({
      theme: "dark",
      viewportWidthPx: 1024,
      controls: [control({ fg: LIGHT_TEXT, bg: { state: "known", rgb: PANEL } })],
      paper: { state: "absent" },
    }));
    const report = buildVisualQcReport(mergeScreenThemeChecks(loadSnapshot(), results));
    expect(report.findings.some((f) => f.checkId === "contrast-dark-1024")).toBe(true);
    expect(hasVisualQcFindings(report)).toBe(true);
    const skipped = report.coverage.skippedChecks.find((c) => c.checkId === "paper-dark-1024");
    expect(skipped?.reason).toMatch(/not checked: no sheet paper/);
    expect(hasUnknownCoverage(report)).toBe(true);
  });

  it("replaces earlier findings of the same check when a run is folded in again", () => {
    const failing = runScreenThemeChecks(sample({ controls: [control({ fg: LIGHT_TEXT })] }));
    const passing = runScreenThemeChecks(sample());
    const twice = mergeScreenThemeChecks(mergeScreenThemeChecks(loadSnapshot(), failing), passing);
    expect(twice.findings?.filter((f) => f.checkId === "contrast-light-1440")).toHaveLength(0);
  });

  it("maps an unknown to a check that did not run, with the reason", () => {
    const { check, findings } = toVisualQcEntries(checkControlContrast(sample({ controls: [] })));
    expect(check.ran).toBe(false);
    expect(check.skipReason).toMatch(/^contrast not checked: no visible control/);
    expect(findings).toHaveLength(0);
  });
});
