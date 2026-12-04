/** @jest-environment node */
import { resolve } from "node:path";
import { reviewNativeSubsystem, type ModelState, type NativeSubsystemRecipe } from "@permitzip/bim-kernel";
import { KIT_EXAMPLE_SOURCES } from "@permitzip/bim-script";
import { runExample } from "../src/examples";

const REPO_ROOT = resolve(__dirname, "../../..");
const SOURCE = KIT_EXAMPLE_SOURCES["native-subsystem-layout"] ?? "";
const tol = { toleranceMm: 0.1, toleranceDeg: 2 };
const end = (elementId: string) => ({ elementId, port: "interface" });
const recipe: NativeSubsystemRecipe = {
  id: "room-witness",
  members: [
    { id: "g58-handler", typeId: "g58.handler", levelId: "g58-room", zone: "plant room", role: "AHU", pose: { atMm: { x: 0, y: 0, z: 1100 }, rotationDeg: 0, ...tol } },
    { id: "g58-terminal", typeId: "g58.terminal", levelId: "g58-room", zone: "service bay", role: "Terminal", pose: { atMm: { x: 1800, y: 1000, z: 1100 }, rotationDeg: 90, ...tol } },
  ],
  interfaces: [{
    id: "named-supply", kind: "route", domain: "duct", systemId: "g58-air-system", service: "supply_air", from: end("g58-handler"), to: end("g58-terminal"), ...tol,
    path: [
      { elementId: "g58-air-s1", enter: "start", exit: "end" },
      { elementId: "g58-air-f1", enter: "a", exit: "b" },
      { elementId: "g58-air-s2", enter: "start", exit: "end" },
    ],
  }],
};
let model: ModelState;

beforeAll(async () => {
  ({ model } = await runExample(SOURCE, { repoRoot: REPO_ROOT, modelId: "native-subsystem-witness" }));
}, 120_000);

it("uses the landed native parts and reciprocal ports in the greenhouse and mechanical paths, not a waypoints-only graph", () => {
  expect(Object.values(model.elements).filter((record) => record.kind === "part")).toHaveLength(10);
  expect(model.elements["g58-heat-s1"]).toMatchObject({ kind: "run_segment", links: { start: end("g58-buffer"), end: end("g58-growpipe") } });
  expect(model.elements["g58-drainage-s1"]).toMatchObject({
    kind: "run_segment", start: { z: 1800 }, end: { z: 1774.583 }, links: { start: end("g58-gutter"), end: end("g58-drain") },
  });
  const result = reviewNativeSubsystem(model, recipe);
  expect(result.status).toBe("layouts_verified");
  const witness = result.interfaces[0];
  expect(witness?.status).toBe("native_route_verified");
  expect(witness?.joints).toHaveLength(8);
  expect(witness?.joints[0]).toMatchObject({ atMm: { x: 100, y: 0, z: 5700 }, direction: { x: 1, y: 0, z: 0 }, link: { elementId: "g58-air-s1", port: "start" } });
  expect(witness?.joints[7]).toMatchObject({ atMm: { x: 1800, y: 900, z: 5700 }, link: { elementId: "g58-air-s2", port: "end" } });
  expect(witness?.joints[7]?.direction.y).toBe(-1);
  expect(reviewNativeSubsystem({ ...model, revision: model.revision + 1 as ModelState["revision"] }, recipe).digest).toBe(result.digest);
});

it("gives no credit to a missing path, skipped elbow, or the wrong system", () => {
  const planned = recipe.interfaces[0];
  if (planned?.kind !== "route" || !planned.path?.[0] || !planned.path[2]) throw new Error("Missing test witness.");
  const first = planned.path[0];
  const last = planned.path[2];
  const verify = (interfaces: NativeSubsystemRecipe["interfaces"]) => reviewNativeSubsystem(model, { ...recipe, interfaces }).interfaces[0];
  expect(verify([{ ...planned, path: [] }])).toMatchObject({ status: "unresolved", issues: [{ code: "route_not_supplied" }] });
  expect(verify([{ ...planned, path: [first, last] }])).toMatchObject({ status: "unresolved", issues: expect.arrayContaining([expect.objectContaining({ code: "joint_link" })]) });
  expect(verify([{ ...planned, systemId: "g58-storm-system" }])).toMatchObject({ status: "unresolved", issues: expect.arrayContaining([expect.objectContaining({ code: "system_missing" })]) });
  expect(() => verify([{ ...planned, path: [first, first] }])).toThrow("cannot repeat a native element");
});

it("pins the observed geometry, pose and service zone and refuses same-level-looking positions on different datums", () => {
  const original = reviewNativeSubsystem(model, recipe);
  const terminal = model.elements["g58-terminal"];
  const greenhouse = model.elements["g58-greenhouse"];
  if (terminal?.kind !== "part" || greenhouse?.kind !== "level") throw new Error("Missing test witness.");
  if (!terminal.partition) throw new Error("Missing test witness's native partition.");
  const wrongZone = { ...terminal, partition: { ...terminal.partition, zone: "same pose, wrong zone" } };
  const incorrect = reviewNativeSubsystem({ ...model, elements: { ...model.elements, [terminal.id]: wrongZone } }, recipe);
  expect(incorrect.status).toBe("unresolved");
  expect(incorrect.digest).not.toBe(original.digest);
  expect(incorrect.members[1]?.issues).toEqual([{ code: "member_zone", subject: terminal.id }]);
  const wrongFloorRecipe = structuredClone(recipe);
  const target = wrongFloorRecipe.members[1];
  if (!target) throw new Error("Missing test witness's target.");
  target.levelId = greenhouse.id;
  const wrongFloor = reviewNativeSubsystem({ ...model, elements: { ...model.elements, [terminal.id]: { ...terminal, levelId: greenhouse.id } } }, wrongFloorRecipe);
  expect(wrongFloor.interfaces[0]?.issues).toContainEqual(expect.objectContaining({ code: "joint_position" }));
});

it("reports posed greenhouse references as geometry only, and never creates connections from alignment", () => {
  const referenceMembers = ([
    ["screen", "Screen motor", 5400, 90],
    ["climate", "Climate control disconnect", 5600, -90],
  ] as const).map(([name, role, y, rotationDeg]) => ({
    id: `g58-${name}`, role, typeId: `g58.${name}`, levelId: "g58-greenhouse", zone: "canopy", pose: { atMm: { x: 0, y, z: 2300 }, rotationDeg, ...tol },
  }));
  const attachmentRecipe: NativeSubsystemRecipe = {
    id: "screen-climate-witness", members: referenceMembers, interfaces: [{
      id: "reference", kind: "attachment", connectorDomain: "electrical", service: "power", from: end("g58-screen"), to: end("g58-climate"), ...tol,
    }],
  };
  const row = reviewNativeSubsystem(model, attachmentRecipe).interfaces[0];
  expect(row?.status).toBe("references_aligned");
  expect(row?.joints.map((joint) => joint.atMm)).toEqual([{ x: 0, y: 5500, z: 3600 }, { x: 0, y: 5500, z: 3600 }]);
  expect(row?.joints.map((joint) => joint.link)).toEqual([undefined, undefined]);
  expect(model.elements["g58-screen"]).not.toHaveProperty("links");
});

it("does not apply part placements when the same authored IDs are listed twice", async () => {
  const duplicate = SOURCE.replace("[...glass, ...mechanical].map", "[...glass, ...mechanical, glass[0]!].map");
  expect(duplicate).not.toBe(SOURCE);
  await expect(runExample(duplicate, { repoRoot: REPO_ROOT, modelId: "duplicate-subsystem-witness" })).rejects.toThrow("must have a fresh, unique model ID");
}, 120_000);
