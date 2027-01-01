/** @jest-environment node */
import { buildViewScene } from "../src";
import { element, twoLevels } from "./a13a-fixtures";

function riser(end: "cap" | "bend", duct = false) {
  const m = twoLevels();
  const at = { x: 0, y: 0 };
  const service = duct
    ? { domain: "duct", size: { shape: "round", diameter: 150 }, system: { id: "sys", kind: "supply_air", name: "Supply" } }
    : { domain: "pipe", size: { shape: "pipe", nominalMm: 25.4, material: "copper" }, system: { id: "sys", kind: "domestic_cold_water", name: "Water" } };
  m.ok({
    type: "route_run", idPrefix: "r", levelId: "L1", ...service, elevationMm: 300,
    points: [{ ...at, elevationMm: 300 }, { ...at, elevationMm: 2800 }, ...(end === "bend" ? [{ x: 1800, y: 0, elevationMm: 2800 }] : [])],
    capEnd: end === "cap",
  });
  const run = element(m.head, "r-s1");
  if (run.kind !== "run_segment" || !run.links.end) throw new Error("Expected a connected riser");
  const fitting = run.links.end.elementId;
  expect(element(m.head, fitting).kind).toBe("run_fitting");
  m.ok({
    type: "create_view", viewId: "plan", name: "Riser", viewType: "floor_plan",
    crop: { min: { x: -1500, y: -1500 }, max: { x: 3000, y: 1500 } },
    props: { level: "Level 1", scale: 96, detailLevel: "coarse", viewTopMm: 3500, showLineCodes: false },
  });
  if (!duct) {
    m.ok({
      type: "add_drawing_item", itemId: "size", ownerId: "plan", shape: "tag", points: [{ x: 1100, y: 850 }],
      tag: { elementId: run.id, template: "pipe_size", leader: true, anchorT: 0.5 },
    });
  }
  const ink = (viewTopMm: number, hiddenElementIds: string[] = [], detailLevel = "coarse") => {
    m.ok({ type: "set_view_properties", viewId: "plan", props: { viewTopMm, hiddenElementIds, detailLevel } });
    const { scene } = buildViewScene(m.head, "plan", [], { traceSources: true });
    return (id: string) => scene.primitives.filter(p => p.source?.elementId === id && !p.source.item && (p.kind === "circle" || p.kind === "line"));
  };
  return { ink, run: run.id, fitting };
}

it.each(["bend", "cap"] as const)("prints the riser when the %s is above the plan or hidden by id", end => {
  const { ink, run, fitting } = riser(end);
  const full = ink(3500);
  if (end === "bend") {
    expect(full(fitting).length).toBeGreaterThan(0);
    expect(full(run)).toHaveLength(0);
  } else {
    // A single-line cap has no symbol when seen end-on.
    expect(full(fitting)).toHaveLength(0);
    expect(full(run).filter(p => p.kind === "circle")).toHaveLength(2);
  }
  const cut = ink(1500);
  expect(cut(fitting)).toHaveLength(0);
  expect(cut(run).filter(p => p.kind === "circle")).toHaveLength(2);
  const hidden = ink(3500, [fitting]);
  expect(hidden(fitting)).toHaveLength(0);
  expect(hidden(run)).toEqual(cut(run));
  expect(ink(1500, [run])(run)).toHaveLength(0);
  expect(ink(3500)(run)).toEqual(full(run));
});

it("leaves the fine-detail symbol to a visible cap", () => {
  const { ink, run, fitting } = riser("cap");
  const full = ink(3500, [], "fine");
  expect(full(fitting).length).toBeGreaterThan(0);
  expect(full(run)).toHaveLength(0);
});

it("keeps a duct riser visible below its hidden cap", () => {
  const { ink, run, fitting } = riser("cap", true);
  expect(ink(3500, [fitting])(run).length).toBeGreaterThan(0);
});
