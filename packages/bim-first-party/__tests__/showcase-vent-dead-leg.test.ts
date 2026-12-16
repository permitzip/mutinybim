/**
 * @jest-environment node
 *
 * Showcase P-105: two identical VTR risers whose header tee vents a drain,
 * with a capped dead leg below the tee. One is left as found (the control:
 * the venting check flags the leg, IPC 905.2); the other is trimmed back to
 * its tee along its own axis, the tee becomes an elbow and the check clears.
 */
import { validateModel, type ModelState, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { analyzeVentLayout } from "@permitzip/bim-pack-plumbing";
import { createShowcaseDemoModel } from "../src/seed";
import {
  VENT_DEAD_LEG_AS_FOUND,
  VENT_DEAD_LEG_ELEVATION,
  VENT_DEAD_LEG_FOOT_MM,
  VENT_DEAD_LEG_PLAN,
  VENT_DEAD_LEG_SHEET,
  VENT_DEAD_LEG_SYSTEM,
  VENT_DEAD_LEG_TEE_MM,
  VENT_DEAD_LEG_TOP_MM,
  VENT_DEAD_LEG_TRIMMED,
} from "../src/seed/showcase-vent-dead-leg";

describe("Showcase P-105: a vent dead leg trimmed back to its tee", () => {
  let m: ModelState;
  beforeAll(() => {
    m = createShowcaseDemoModel();
  });

  const seg = (id: string): RunSegment => {
    const el = m.elements[id];
    if (el?.kind !== "run_segment") throw new Error(`${id} is not a segment`);
    return el;
  };
  const fit = (id: string): RunFitting => {
    const el = m.elements[id];
    if (el?.kind !== "run_fitting") throw new Error(`${id} is not a fitting`);
    return el;
  };
  const riser = (prefix: string) => seg(`${prefix}-riser-s1`);

  it("the control is as found: a capped dead leg below its header tee", () => {
    const r = riser(VENT_DEAD_LEG_AS_FOUND);
    expect(r.start.z).toBeCloseTo(VENT_DEAD_LEG_TOP_MM, 3);
    expect(r.end.z).toBeCloseTo(VENT_DEAD_LEG_FOOT_MM, 3);
    expect(fit(r.links.end!.elementId).fittingType).toBe("cap");
    expect(r.branches).toHaveLength(1);
  });

  it("the trimmed riser ends at its old tee, now a 90° elbow into the header, with no cap left", () => {
    const r = riser(VENT_DEAD_LEG_TRIMMED);
    expect(r.start.z).toBeCloseTo(VENT_DEAD_LEG_TOP_MM, 3);
    expect(r.end.z).toBeCloseTo(VENT_DEAD_LEG_TEE_MM, 3);
    expect(r.branches).toEqual([]);
    const elbow = fit(r.links.end!.elementId);
    expect(elbow.fittingType).toBe("elbow");
    expect(elbow.angleDeg).toBe(90);
    expect(elbow.ports.map((p) => p.link?.elementId)).toEqual([r.id, `${VENT_DEAD_LEG_TRIMMED}-header-s3`]);
    const caps = Object.values(m.elements).filter((el) => el.kind === "run_fitting" && el.fittingType === "cap" && el.id.startsWith(VENT_DEAD_LEG_TRIMMED));
    expect(caps).toEqual([]);
  });

  it("the venting check flags the control's dead leg and is clear on the trimmed riser (IPC 905.2)", () => {
    const ours = analyzeVentLayout(m).findings.filter((f) => f.systemId === VENT_DEAD_LEG_SYSTEM);
    expect(ours.map((f) => [f.code, f.anchorId])).toEqual([["vent_cannot_drain", `${VENT_DEAD_LEG_AS_FOUND}-riser-s1`]]);
  });

  it("raises no issue on the demo's runs, and is drawn only on its own sheet", () => {
    const ids = new Set(Object.values(m.elements).filter((el) => el.id.startsWith("p105-")).map((el) => el.id));
    expect(validateModel(m).filter((issue) => issue.elementIds.some((id) => ids.has(id)))).toEqual([]);
    expect(m.elements[VENT_DEAD_LEG_SHEET]?.kind).toBe("sheet");
    expect(m.elements[VENT_DEAD_LEG_PLAN]?.kind).toBe("view");
    expect(m.elements[VENT_DEAD_LEG_ELEVATION]?.kind).toBe("view");
    const p102Diagrams = Object.values(m.elements).filter((el) => el.kind === "view" && JSON.stringify(el).includes("plumbing_riser") && JSON.stringify(el).includes("\"vent\""));
    for (const v of p102Diagrams) expect(JSON.stringify(v)).toContain(VENT_DEAD_LEG_SYSTEM);
  });
});
