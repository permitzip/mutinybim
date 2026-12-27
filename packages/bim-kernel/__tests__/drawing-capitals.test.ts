/** @jest-environment node */
/** Every word a drawing prints is in capitals. The model, and the scene checks read, keep the words as they were typed. */
import { buildSheetSceneFor, drawingCaps, estimateTextWidthMm, fitTextToWidth, layoutNote, markupToPrimitives, layoutMarkupLabels, printSceneHash, sceneToSvg, sheetProof, textWidth, wrapTextToWidth, type DrawingItem, type Primitive, type SheetScene } from "../src";
import { element, twoLevels } from "./a13a-fixtures";

/** The words of each text in an SVG. */
const words = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => (m[1] ?? "").replace(/\u00a0/g, " ").trim()).filter(Boolean);
const sceneOf = (text: string, extra: Partial<Extract<Primitive, { kind: "text" }>> = {}): SheetScene => ({
  paper: { x: 400, y: 300 }, revision: 0, tags: [], dimensions: [], details: [], schedule: [],
  primitives: [{ kind: "text", at: { x: 100, y: 100 }, text, size: 2.5, anchor: "start", ...extra }],
});

function sheet() {
  const m = twoLevels("capitals");
  m.ok({ type: "create_element", kind: "grid", elementId: "g1", label: "a.1", levelId: "L1", placement: { kind: "line", start: { x: 0, y: -3000 }, end: { x: 0, y: 9000 } } });
  m.ok({ type: "create_view", viewId: "v", name: "Mechanical plan", viewType: "floor_plan", crop: { min: { x: -3000, y: -4000 }, max: { x: 9000, y: 10_000 } }, props: { level: "Level 1", scale: 50 } });
  m.ok({ type: "create_text_note", itemId: "in-view", ownerId: "v", at: { x: 1000, y: 4000 }, width: 60, paragraphs: [{ runs: [{ text: "Coordinate with the " }, { text: "architect", bold: true }] }] });
  m.ok({ type: "create_sheet", sheetId: "s", number: "m-101", name: "First floor plan" });
  m.ok({ type: "place_viewport", viewportId: "vp", sheetId: "s", viewId: "v", center: { x: 300, y: 250 }, scale: 50 });
  m.ok({ type: "create_text_note", itemId: "on-sheet", ownerId: "s", at: { x: 60, y: 500 }, width: 80, paragraphs: [{ runs: [{ text: "Seal all supply joints" }], list: { kind: "numbered", level: 1 } }] });
  return m;
}

describe("capitals on drawings", () => {
  it("prints the title block, view titles, grids, notes and list letters in capitals", () => {
    const m = sheet();
    const scene = buildSheetSceneFor(m.head, "s", { projectName: "Riverside clinic" });
    const printed = words(sceneToSvg(scene));
    expect(printed.filter((w) => /\p{Ll}/u.test(w))).toEqual([]);
    const all = printed.join(" ");
    for (const w of ["FIRST FLOOR PLAN", "RIVERSIDE CLINIC", "MECHANICAL PLAN", "A.1", "COORDINATE WITH THE", "ARCHITECT", "SEAL ALL SUPPLY JOINTS", "A."]) expect(all).toContain(w);
    // The stored words don't change, and neither do the ones the checks compare with the model.
    expect(JSON.stringify(element(m.head, "on-sheet"))).toContain("Seal all supply joints");
    expect(JSON.stringify(scene.textBlocks)).toContain("Seal all");
    expect(sheetProof(m.head, "s", { projectName: "Riverside clinic" }).findings.filter((f) => f.kind === "collision")).toEqual([]);
  });

  it("prints review labels in capitals", () => {
    const mark = { id: "r", kind: "drawing_item", shape: "markup", ownerId: "s", version: 1, authoredRev: {}, points: [{ x: 50, y: 50 }, { x: 70, y: 60 }], markup: { tool: "marker", status: "open", widthMm: 1.8, color: "#dc2626", note: "Verify demand" } } as unknown as DrawingItem;
    const [label] = layoutMarkupLabels([mark], { x: 400, y: 300 });
    const svg = sceneToSvg({ ...sceneOf(""), primitives: markupToPrimitives(mark, { label }) });
    expect(words(svg)).toEqual(["VERIFY DEMAND"]);
  });

  it("keeps Greek symbols and the micro sign, whose capitals say something else", () => {
    expect(drawingCaps("10 µm, 3 μm, η 0.9, Δp 5 kPa, 4 Ω, é")).toBe("10 µM, 3 μM, η 0.9, ΔP 5 KPA, 4 Ω, É");
  });

  it("measures the capitals it prints, so wrapped and fitted text stays inside its box", () => {
    const text = "Provide volume dampers at all branch takeoffs";
    const caps = text.toUpperCase();
    expect(textWidth("regular", text, 3)).toBeCloseTo(textWidth("regular", caps, 3), 9);
    expect(textWidth("regular", "ß", 3)).toBeCloseTo(textWidth("regular", "SS", 3), 9);
    expect(estimateTextWidthMm(text, 2.5)).toBeCloseTo(estimateTextWidthMm(caps, 2.5), 9);
    expect(wrapTextToWidth(text, 40, 2.5).map(drawingCaps)).toEqual(wrapTextToWidth(caps, 40, 2.5));
    expect(drawingCaps(fitTextToWidth(text, 2.5, 40))).toBe(fitTextToWidth(caps, 2.5, 40));
    const lines = (t: string) => layoutNote([{ runs: [{ text: t }] }], { width: 40, height: null }).lines.map((l) => ({ words: drawingCaps(l.pieces.map((p) => p.text).join("")), right: Math.round(l.right * 1e6) }));
    expect(lines(text)).toEqual(lines(caps));
  });

  it("covers the whole label with its opaque background", () => {
    const svg = sceneToSvg(sceneOf("Warm water main", { mask: true }));
    const mask = Number(/<rect [^>]*width="([\d.]+)"[^>]*fill="#fff" stroke="none"/.exec(svg)?.[1]);
    expect(mask).toBeGreaterThan(textWidth("regular", "WARM WATER MAIN", 2.5 / 0.72));
  });

  it("gives the print hash of what prints, so case alone is no revision", () => {
    expect(printSceneHash(sceneOf("Supply air"))).toBe(printSceneHash(sceneOf("SUPPLY AIR")));
    expect(printSceneHash(sceneOf("Supply air"))).not.toBe(printSceneHash(sceneOf("RETURN AIR")));
  });
});
