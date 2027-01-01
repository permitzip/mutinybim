/** @jest-environment node */
import { asElementId, sliceModel, validateModel, type ModelState } from "@permitzip/bim-kernel";
import { Building, TYPES } from "../../bim-kernel/__tests__/fixtures/electrical-building";
import { summarizeModel, SyncClient, validationIssues } from "../src";
import { serverProtocol } from "../src/protocol-version";

function twoStoreys(): ModelState {
  const b = new Building();
  b.ok({ type: "create_level", levelId: "upper", name: "Upper", elevationMm: 3600 });
  b.place("board", "panel208", { panel_name: "P" });
  b.place("local", "receptacle");
  b.ok({ type: "place_part", partId: "remote", typeId: "type-light", partType: TYPES.light, levelId: "upper", position: { x: 0, y: 800 }, mark: "L", values: {} });
  b.ok({ type: "create_service_link", linkId: "branch", sourceId: "board", positions: [1], members: [{ elementId: "local" }, { elementId: "remote" }] });
  b.valid();
  return b.head;
}

it("only sends a circuit move to a server that checks the physical source, including on retry", () => {
  const model = twoStoreys();
  const current = serverProtocol();
  const older = { ...current, features: current.features.filter(f => f !== "links:source_trade") };
  const sent: string[] = [];
  const client = new SyncClient({ send: data => sent.push(data), close: () => {} }, { kind: "human", id: "editor", name: "Editor" }, {}, 60_000, { meter: null });
  const welcome = (protocol: typeof current) => client.receive(JSON.stringify({ type: "welcome", protocol, model }));
  const commands = () => sent.filter(data => data.includes('"type":"command"'));
  const remove = { type: "remove_link_members" as const, linkId: "branch", elementIds: ["local"] };
  const create = { type: "create_service_link" as const, sourceId: "board", linkId: "spare", positions: [3], expectedSourceTrade: "electrical", members: [{ elementId: "local" }] };
  const move = { type: "batch_service_links" as const, label: "Move receptacle", commands: [remove, create] };
  try {
    client.opened();
    welcome(older);
    const blocked = { ok: false, error: { message: expect.stringMatching(/model server/i) } };
    expect(client.submit(move)).toMatchObject(blocked);
    expect(client.submit({ type: "batch_edits", commands: [remove, create] })).toMatchObject(blocked);
    expect(client.submit({ type: "add_link_members", linkId: "branch", members: create.members, expectedSourceTrade: "electrical" })).toMatchObject(blocked);
    expect(commands()).toHaveLength(0);
    welcome(current);
    expect(client.submit(move).ok).toBe(true);
    expect(commands()).toHaveLength(1);
    client.closed();
    client.opened();
    client.resendPending();
    welcome(older);
    expect(commands()).toHaveLength(1);
    expect(client.saveState()).toMatchObject({ pending: 1, unconfirmed: true, message: expect.stringMatching(/circuit/i) });
    welcome(current);
    expect(commands().slice(1)).toEqual(commands().slice(0, 1));
  } finally {
    client.dispose();
  }
});

it("checks the same global link from the source floor, the load floor and a smaller zone", () => {
  const model = twoStoreys();
  for (const area of [{ level: "Level 1" }, { level: "Upper" }, { level: "Upper", zone: "West" }]) {
    const slice = sliceModel(model, { areas: [area] });
    expect(slice.elements.branch).toBeDefined();
    expect(slice.elements.board !== undefined).toBe(area.level === "Level 1");
    expect(slice.elements.remote !== undefined).toBe(area.level === "Upper" && !area.zone);
    expect(validationIssues(slice, 50, "visible-slice")).toMatchObject({ total: 0, issues: [], note: expect.stringContaining("service link") });
    expect(summarizeModel(slice, "visible-slice").openIssues).toBe(0);
  }
});

it("keeps missing members strict in full checks and checks visible back-references even in a slice", () => {
  const model = twoStoreys();
  const elements = { ...model.elements };
  delete elements.remote;
  const broken = { ...model, elements };
  expect(validateModel(broken)).toEqual([expect.objectContaining({ code: "element_not_found", elementIds: ["branch"] })]);
  expect(validationIssues(broken).total).toBe(1);
  expect(summarizeModel(broken).openIssues).toBe(1);

  const local = elements.local;
  if (local?.kind !== "part") throw new Error("missing local load");
  const inconsistent = { ...broken, elements: { ...elements, local: { ...local, served: {} } } };
  expect(validationIssues(inconsistent, 50, "visible-slice").issues).toEqual([expect.objectContaining({ code: "disconnected", elementIds: ["branch", "local"] })]);
  expect(summarizeModel(inconsistent, "visible-slice").openIssues).toBe(1);
});

it("still catches bad visible records, repeated assignments and missing global links", () => {
  const model = twoStoreys();
  const branch = model.elements.branch;
  if (branch?.kind !== "service_link") throw new Error("missing branch");
  const run = asElementId("other-storey-run");
  const slice = sliceModel(model, { areas: [{ level: "Level 1" }] });
  const changed = { ...branch, realizedBy: [run, run, asElementId("local")], members: [...branch.members, ...branch.members.slice(1), { elementId: asElementId("upper"), connector: "power" }] };
  const invalid = { ...slice, elements: { ...slice.elements, branch: changed } };
  expect(validationIssues(invalid, 50, "visible-slice").issues.map(i => i.code)).toEqual(["invalid_value", "wrong_kind", "invalid_value", "element_not_found"]);
  const elements = { ...slice.elements };
  delete elements.branch;
  expect(validationIssues({ ...slice, elements }, 50, "visible-slice").issues.map(i => i.code)).toEqual(["disconnected", "disconnected"]);
});

it("checks placement on a planned import whose type is outside the loaded area", () => {
  const slice = sliceModel(twoStoreys(), { areas: [{ level: "Level 1" }] });
  const local = slice.elements.local;
  if (local?.kind !== "part") throw new Error("missing local load");
  const imported = { ...local, mark: "", provenance: { source: "import" }, typeId: asElementId("unloaded"), planned: {}, planeId: asElementId("plane") };
  const partial = { ...slice, elements: { ...slice.elements, local: imported } };
  expect(validationIssues(partial, 50, "visible-slice").issues).toEqual([
    expect.objectContaining({ code: "unsupported_geometry", message: expect.stringContaining("local isn't placed") }),
  ]);
  expect(validateModel(partial)).toContainEqual(expect.objectContaining({ code: "element_not_found", elementIds: ["local"] }));
});
