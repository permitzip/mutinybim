/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_SETTINGS, ROUTING_PROFILE_FEATURE, asRevision, executeCommand, fittingBody, reviewRouteSelection,
  effectiveSnapHeadings, isLegalTurnAngle, legalRunAngles,
  withUpgradePolicy, type Command, type ModelState, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { exportIfc, readStep, danglingReferences, entityCounts } from "../src";

type Route = Extract<Command, { type: "route_run" }>;
function command(family: "tray" | "busway" | "supply" | "return"): Route {
  const y = { tray: 1000, busway: 6000, supply: 11000, return: 16000 }[family];
  const kinds = { tray: "electrical.data_tray", busway: "electrical.busway_path", supply: "chilled_water_supply", return: "chilled_water_return" };
  return {
    type: "route_run", idPrefix: family, levelId: "L1", domain: family === "tray" || family === "busway" ? "profile" : "pipe",
    size: family === "tray" ? { shape: "rect", width: 450, height: 100, openWallMm: 2 }
      : family === "busway" ? { shape: "rect", width: 200, height: 120 } : { shape: "pipe", material: "steel", nominalMm: 50.8, spec: "sch40" },
    system: { id: `sys-${family}`, kind: kinds[family], name: `Synthetic ${family}` },
    elevationMm: 3000, points: [{ x: 0, y }, { x: 6000, y }, { x: 6000, y: y + 3200 }],
  };
}
const setup: ModelState = { modelId: "synthetic-data-hall", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const level = { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 } as const;
function checked(model: ModelState, cmd: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(model, cmd));
  if (!result.ok) throw new Error(result.error.message);
  return result.model;
}
const drawing = () => (["tray", "busway", "supply", "return"] as const).reduce((model, name) => checked(model, command(name)), checked(setup, level));
const review = (family: string) => ({ system: `sys-${family}`, members: [`${family}-s1`, `${family}-s2`, `${family}-f1`],
  expectedOpen: [{ elementId: `${family}-s1`, port: "start" }, { elementId: `${family}-s2`, port: "end" }] });

it("routes four distinct native systems, checks continuity and dimensions, and refuses false positive coverage", () => {
  const model = drawing();
  for (const kind of ["tray", "busway", "supply", "return"]) {
    const result = reviewRouteSelection(model, review(kind));
    expect(result.standing).toBe("continuous_selection");
    expect(result.components).toHaveLength(1);
    expect(result.issues).toEqual([]);
    expect(result.intentionalOpen).toHaveLength(2);
    expect(result.members.find((member) => member.id === `${kind}-s1`)).toMatchObject({
      axisLength: { kind: "length", unit: "m", value: 6 },
    });
  }
  const tray = reviewRouteSelection(model, review("tray"));
  expect(tray.system).toMatchObject({ kind: "electrical.data_tray", domain: "profile", discipline: "electrical" });
  expect(tray.members.find(({ id }) => id === "tray-s1")).toMatchObject({ size: { width: { value: 0.45 }, height: { value: 0.1 }, openWall: { value: 0.002 } } });
  expect(tray.members.find(({ id }) => id === "tray-f1")).toMatchObject({ family: "profile.data_tray.bend", turnDegrees: 90 });
  expect(reviewRouteSelection(model, review("busway")).members.find(({ id }) => id === "busway-f1")).toMatchObject({ family: "profile.busway.bend" });
  expect(reviewRouteSelection(model, review("supply")).members.find(({ id }) => id === "supply-s1")).toMatchObject({
    size: { nominal: { value: 0.0508 }, material: "steel", spec: "sch40" },
  });
  expect(fittingBody(model.elements, model.elements["tray-f1"] as RunFitting).tubes).toHaveLength(3);
  expect(fittingBody(model.elements, model.elements["busway-f1"] as RunFitting).tubes).toHaveLength(1);
  const excluded = reviewRouteSelection(model, { ...review("tray"), members: ["tray-s1", "tray-s2", "busway-f1", "missing"] });
  expect(excluded.standing).toBe("incomplete");
  expect(excluded.components).toHaveLength(2);
  expect(excluded.outside).toHaveLength(2);
  expect(excluded.excluded).toEqual([{ id: "busway-f1", reason: "different_system" }, { id: "missing", reason: "missing" }]);
  expect(reviewRouteSelection(model, { ...review("supply"), expectedOpen: [] })).toMatchObject({ standing: "incomplete", unexpectedOpen: review("supply").expectedOpen });
  const member = model.elements["tray-s1"] as RunSegment;
  const lostBackLink = { ...model, elements: { ...model.elements, "tray-s1": { ...member, links: {} } } };
  expect(reviewRouteSelection(lostBackLink, review("tray"))).toMatchObject({ standing: "incomplete",
    unexpectedOpen: [{ elementId: "tray-s1", port: "end" }], issues: [expect.objectContaining({ code: "disconnected" })] });
  const continuation = checked(model, { ...command("tray"), idPrefix: "continuation", from: { kind: "run_end", elementId: "tray-s2", port: "end" },
    points: [{ x: 6000, y: 6800 }] });
  expect(reviewRouteSelection(continuation, { ...review("tray"), members: [...review("tray").members, "continuation-s1"],
    expectedOpen: [{ elementId: "tray-s1", port: "start" }, { elementId: "continuation-s1", port: "end" }] })
    .standing).toBe("continuous_selection");
});

it("won't hide constraints or carry a new profile through an older protocol", () => {
  const model = checked(setup, level), tray = command("tray");
  const run = (input: Route, supports = true) => withUpgradePolicy((feature) => supports || feature !== ROUTING_PROFILE_FEATURE, () => executeCommand(model, input));
  expect(run(tray, false)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/server does not store/) } });
  expect(run({ ...tray, size: { shape: "rect", width: 450, height: 100 } })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/needs a wall thickness/) } });
  expect(run({ ...tray, points: [{ x: 1000, y: 1000 }, { x: 6000, y: 1000 }, { x: 9000, y: 4000 }] })).toMatchObject({ ok: false });
  const legal = legalRunAngles({ domain: "profile" });
  expect(isLegalTurnAngle(legal, 45)).toBe(false);
  expect(isLegalTurnAngle(legal, 90)).toBe(true);
  expect(effectiveSnapHeadings(legal, "free")).toBeNull();
  expect(run({ ...tray, points: [{ x: 1000, y: 1000 }, { x: 6000, y: 3500 }, { x: 4500, y: 6500 }] })).toMatchObject({ ok: true });
  expect(run({ ...tray, points: [{ x: 1000, y: 1000 }, { x: 6000, y: 1000, elevationMm: 6000 }] })).toMatchObject({ ok: false });
  expect(run({ ...tray, capEnd: true })).toMatchObject({ ok: false });
  expect(run({ ...tray, system: { ...tray.system, kind: "electrical.busway_path" } })).toMatchObject({ ok: false });
  expect(Object.keys(model.elements)).toEqual(["L1"]);
});

it("writes real IFC4.3 carrier and busbar occurrences, pipe material, systems and port links", () => {
  const model = drawing();
  const out = exportIfc({ model, project: { id: "synthetic-data-hall", name: "Synthetic data hall" }, timeStamp: "2026-01-01T00:00:00Z" });
  const file = readStep(out.text), counts = entityCounts(file);
  expect(file.schemas).toEqual(["IFC4X3_ADD2"]);
  expect(danglingReferences(file)).toEqual([]);
  expect(counts).toMatchObject({ IFCCABLECARRIERSEGMENT: 2, IFCCABLECARRIERFITTING: 1, IFCCABLESEGMENT: 2, IFCCABLEFITTING: 1,
    IFCPIPESEGMENT: 4, IFCPIPEFITTING: 2, IFCDISTRIBUTIONSYSTEM: 4, IFCRELCONNECTSPORTS: 8,
    IFCRELASSOCIATESMATERIAL: 1 });
  expect(out.text).toMatch(/IFCCABLECARRIERSEGMENT.*\.CABLETRAYSEGMENT\./);
  expect(out.text).toMatch(/IFCCABLESEGMENT.*\.BUSBARSEGMENT\./);
  expect(out.text).toContain("'openWallMm'");
  expect(out.text).toContain("'NominalDiameter'");
  expect(out.text).toMatch(/IFCDISTRIBUTIONSYSTEM.*\.CHILLEDWATER\./);
  expect(out.text).toMatch(/IFCDISTRIBUTIONPORT.*\.CABLECARRIER\..*\.DATA\./);
  expect(out.text).toMatch(/IFCDISTRIBUTIONPORT.*\.CABLE\..*\.ELECTRICAL\./);
});
