/**
 * @jest-environment node
 *
 * Showcase sheet M-403: an apartment's air terminals from the built-in
 * residential library (small ceiling diffusers, a sidewall register, a return
 * filter grille, hooded wall caps and a screened intake hood on the facade's
 * outside face), ducted to an ERV that one service link says serves them.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { buildSheetSceneFor, sceneToSvg, validateModel, type BimElement, type PartInstance, type RunSegment } from "@permitzip/bim-kernel";
import {
  RESIDENTIAL_TERMINALS,
  RESIDENTIAL_TERMINALS_ERV,
  RESIDENTIAL_TERMINALS_FACADE,
  RESIDENTIAL_TERMINALS_LINK,
  RESIDENTIAL_TERMINALS_PLAN,
  RESIDENTIAL_TERMINALS_SCHEDULE,
  RESIDENTIAL_TERMINALS_SHEET,
} from "../src/seed/showcase-residential-terminals";

describe("Showcase M-403: residential air terminals, wall caps and intake hood", () => {
  const m = createShowcaseDemoModel();
  const get = <T extends BimElement>(id: string): T => {
    const el = m.elements[id];
    if (!el) throw new Error(`missing ${id}`);
    return el as T;
  };
  const segments = (prefix: string) => Object.values(m.elements).filter((el): el is RunSegment => el.kind === "run_segment" && el.id.startsWith(prefix));

  it("places each terminal from its built-in type with its mark, airflow and room", () => {
    for (const t of Object.values(RESIDENTIAL_TERMINALS)) {
      const part = get<PartInstance>(t.id);
      expect(part).toMatchObject({ kind: "part", typeId: t.type, mark: t.mark });
      expect(part.values).toMatchObject(t.values);
    }
  });

  it("the caps and hood sit on the facade's outside face, the hood 19 ft from the ERV's exhaust cap", () => {
    for (const t of [RESIDENTIAL_TERMINALS.hood, RESIDENTIAL_TERMINALS.cap, RESIDENTIAL_TERMINALS.dryer]) {
      expect(get<PartInstance>(t.id).host).toMatchObject({ kind: "wall_face", elementId: RESIDENTIAL_TERMINALS_FACADE, side: -1 });
      expect(get<PartInstance>(t.id).rotationDeg).toBe(180);
    }
    const x = (id: string) => get<PartInstance>(id).position.x;
    expect(Math.abs(x(RESIDENTIAL_TERMINALS.cap.id) - x(RESIDENTIAL_TERMINALS.hood.id))).toBeCloseTo(19 * 304.8, 0);
  });

  it("the ducts carry the hood's and terminals' airflow, and the ERV serves the grille, diffuser, cap and hood", () => {
    const oa = segments("m403-oa-hood-");
    expect(oa.length).toBeGreaterThanOrEqual(2);
    expect(oa[0]!.links.start).toEqual({ elementId: RESIDENTIAL_TERMINALS.hood.id, port: "outlet" });
    const cap = segments("m403-ea-cap-");
    expect(cap.some((s) => s.links.end?.elementId === RESIDENTIAL_TERMINALS.cap.id && s.links.end.port === "inlet")).toBe(true);
    expect(get<PartInstance>(RESIDENTIAL_TERMINALS.bath.id).links?.neck).toBeDefined();
    expect(get<PartInstance>(RESIDENTIAL_TERMINALS.bedroom.id).links?.neck).toBeDefined();
    const link = m.elements[RESIDENTIAL_TERMINALS_LINK];
    expect(link).toMatchObject({ kind: "service_link", source: { elementId: RESIDENTIAL_TERMINALS_ERV } });
    expect(get<PartInstance>(RESIDENTIAL_TERMINALS.cap.id).served).toEqual({ inlet: RESIDENTIAL_TERMINALS_LINK });
    expect(get<PartInstance>(RESIDENTIAL_TERMINALS.hood.id).served).toEqual({ outlet: RESIDENTIAL_TERMINALS_LINK });
  });

  it("each cap, hood and the register passes its wall through the opening cut for it: no hard clash", () => {
    const engine = new LintEngine();
    engine.build(m);
    const found = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).filter((f) => f.elementIds.some((id) => id.startsWith("m403-")));
    expect(found.filter((f) => f.rule === "clash-hard").map((f) => f.message)).toEqual([]);
    for (const id of ["m403-wo-1", "m403-wo-2", "m403-wo-3", "m403-wo-4"]) expect(m.elements[id]).toMatchObject({ kind: "opening" });
  });

  it("adds no error to the model", () => {
    const ids = new Set(Object.keys(m.elements).filter((id) => id.startsWith("m403-")));
    expect(ids.size).toBeGreaterThanOrEqual(25);
    const errors = validateModel(m).filter((i) => i.elementIds.some((id) => ids.has(id)));
    expect(errors).toEqual([]);
  });

  it("M-403 prints the plan, the tags and the air device schedule; the terminals stay off the building sheets", () => {
    expect(m.elements[RESIDENTIAL_TERMINALS_SHEET]).toMatchObject({ kind: "sheet", number: "M-403" });
    for (const view of [RESIDENTIAL_TERMINALS_PLAN, RESIDENTIAL_TERMINALS_SCHEDULE]) {
      expect(Object.values(m.elements).some((el) => el.kind === "viewport" && (el as { sheetId?: string }).sheetId === RESIDENTIAL_TERMINALS_SHEET && (el as { viewId?: string }).viewId === view)).toBe(true);
    }
    const print = (id: string) => sceneToSvg(buildSheetSceneFor(m, id, { projectName: "Showcase" }));
    const sheet = print(RESIDENTIAL_TERMINALS_SHEET);
    expect(sheet).toContain("RESIDENTIAL AIR TERMINALS");
    for (const text of ["WC-1", "IH-1", "SR-1", "RG-1", "Exterior wall cap, hooded", "Exterior intake hood", "Return filter grille", "450"]) expect(sheet).toContain(text);
    // The building's plan, air device schedule and schematics leave the demo out.
    for (const building of ["sheet-m101", "sheet-m201", "sheet-m202"]) {
      const printed = print(building);
      for (const text of ["IH-1", "ERV-1", "M-403", "Exterior wall cap"]) expect(printed).not.toContain(text);
    }
  });
});
