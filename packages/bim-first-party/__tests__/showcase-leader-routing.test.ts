/**
 * @jest-environment node
 *
 * Showcase S-537: note leaders routed automatically. Each routed leader keeps its target; the routes are straight,
 * bent around another note, re-routed after the duct moved, and one is reported unresolved without stopping printing.
 * The leader placed by hand is drawn as stored.
 */
import { annotationReferencePrintRefusal, buildSheetSceneFor, checkDetailView, documentIndex, executeCommand, leaderRoutes, resolveReference, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { LEADER_ROUTING_ITEMS as I, LEADER_ROUTING_SHEET, LEADER_ROUTING_VIEWS as V } from "../src/seed/showcase-leader-routing";

const m0 = createShowcaseDemoModel("showcase-s537");
const route = (m: ModelState, view: string, note: string) => leaderRoutes(m, view).find((r) => r.itemId === note);
const item = (m: ModelState, view: string, id: string) => (documentIndex(m).itemsByOwner.get(view) ?? []).find((i) => i.id === id);

describe("Showcase S-537", () => {
  it("routes straight, around a note, and after a move, each valid and on its target", () => {
    expect(m0.elements[LEADER_ROUTING_SHEET]).toMatchObject({ number: "S-537" });
    expect(route(m0, V.architectural, I.straightNote)).toMatchObject({ status: "valid", bends: 0, target: "ok" });
    expect(route(m0, V.architectural, I.aroundNote)).toMatchObject({ status: "valid", target: "ok" });
    expect(route(m0, V.architectural, I.aroundNote)?.bends).toBeGreaterThan(0);
    for (const note of [I.ductNote, I.pipeNote]) expect(route(m0, V.mechanical, note)).toMatchObject({ status: "valid", target: "ok" });
    // The duct was raised after its note was drawn: the arrow ends on the duct where it is now.
    expect(item(m0, V.mechanical, I.ductNote)?.note?.leader?.to).toEqual({ x: 1200, y: 0 });
    const view = m0.elements[V.mechanical];
    if (view?.kind !== "view") throw new Error("no view");
    expect(resolveReference(m0, view, { elementId: I.duct, anchor: "end" })).toMatchObject({ state: "ok", at: { x: 1200, y: 300 } });
    // The routed path ends where the reference resolves, not at the stored point (300 mm lower is 12.5 paper mm at 1:24).
    const tip = route(m0, V.mechanical, I.ductNote)?.tip;
    const last = route(m0, V.mechanical, I.ductNote)?.path.at(-1);
    expect(last).toEqual(tip);
  });

  it("leaves the leader placed by hand as stored", () => {
    const manual = item(m0, V.architectural, I.manualNote)?.note?.leader;
    expect(manual?.route).toBeUndefined();
    expect(manual?.elbow).toEqual({ x: 380, y: 270 });
    expect(route(m0, V.architectural, I.manualNote)).toBeUndefined();
  });

  it("reports the footing route unresolved, and the sheet still prints", () => {
    expect(route(m0, V.structural, I.unresolvedNote)).toMatchObject({ status: "unresolved", target: "ok" });
    expect(route(m0, V.structural, I.unresolvedNote)?.issues.map((i) => i.kind)).toContain("crosses_dimension");
    expect(checkDetailView(m0, V.structural).unresolvedLeaderRoutes).toEqual([I.unresolvedNote]);
    const scene = buildSheetSceneFor(m0, LEADER_ROUTING_SHEET, { projectName: "Sample" });
    expect(annotationReferencePrintRefusal(scene.annotationRefProblems)).toBeNull();
  });

  it("re-routes when the dimension is removed", () => {
    const out = executeCommand(m0, { type: "delete_drawing_item", itemId: I.heightDim });
    if (!out.ok) throw new Error(out.error.message);
    expect(route(out.model, V.structural, I.unresolvedNote)).toMatchObject({ status: "valid", target: "ok" });
  });
});
