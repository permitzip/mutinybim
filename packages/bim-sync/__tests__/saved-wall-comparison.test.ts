/** @jest-environment node */
import { DEFAULT_SETTINGS, asElementId, asRevision, type Command, type ModelState, type SavedVersion, type SavedWallComparisonSpec } from "@permitzip/bim-kernel";
import { measure } from "@permitzip/bim-units";
import { InMemoryBranchHost, readSavedWallComparison, type BranchRequest, type BranchServerMessage, type SyncClient } from "../src";
import { attach, avery, expectAnswer, jordan, settle } from "./support/b8-branch-host";

const MODEL = "saved-wall-review";
const START: ModelState = { modelId: MODEL, revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const mm = (value: number) => measure("length", value, "mm");

function create(id: string, y: number): Command {
  return { type: "create_element", elementId: id, kind: "wall", levelId: "level",
    placement: { kind: "line", start: { x: 0, y }, end: { x: 4000, y } }, size: { thicknessMm: 200 } };
}

let host: InMemoryBranchHost;
let writer: SyncClient;
let reader: SyncClient;
let a: SavedVersion;
let b: SavedVersion;
let differentBasis: SavedVersion;
let unnamedBasis: SavedVersion;

beforeAll(async () => {
  host = await InMemoryBranchHost.start(START);
  const write = attach(host.main.hub, avery, "as-built-author", { modelId: MODEL });
  writer = write.client;
  await settle();
  const post = async (command: Command) => {
    const sent = writer.submit(command);
    if (!sent.ok) throw new Error(JSON.stringify(sent.error));
    await settle();
    const outcome = write.outcomes.at(-1);
    if (outcome?.status !== "committed") throw new Error(JSON.stringify(outcome));
  };
  const save = async (name: string) => expectAnswer(await writer.request({ type: "version_save", name }), "version_saved").version;
  await post({ type: "create_level", levelId: "level", name: "Ground", elevationMm: 0 });
  await post({ type: "set_site_crs", crs: { crsCode: "DEMO:ORTHO", horizontalDatum: "Demo horizontal", verticalDatum: "Demo vertical", linearUnit: "m", gridScaleFactor: 0.9999 } });
  await post(create("w-match", 0));
  await post(create("w-reference-only", 2500));
  await post(create("w-fixed", 5000));
  await post(create("w-reused", 7500));
  a = await save("Design");

  await post({ type: "move_line_end", elementId: "w-match", end: "end", to: { x: 4200, y: 0 } });
  await post({ type: "delete_elements", ids: ["w-reference-only"], policy: "refuse" });
  // Exactly the previous plan geometry, but a different stable ID.
  await post(create("w-observed-only", 2500));
  // Deliberate ID reuse with a reset record version is not a continuous wall.
  await post({ type: "delete_elements", ids: ["w-reused"], policy: "refuse" });
  await post(create("w-reused", 9000));
  b = await save("Observed model");

  await post({ type: "move_line_end", elementId: "w-match", end: "end", to: { x: 5300, y: 0 } });
  await post({ type: "set_true_north", angleDeg: 18 });
  differentBasis = await save("Changed registration");
  await post({ type: "set_site_crs", crs: { verticalDatum: null } });
  unnamedBasis = await save("Unnamed datum");
  reader = attach(host.main.hub, jordan, "as-built-reader", { canWrite: false, modelId: MODEL }).client;
  await settle();
});

afterAll(() => { reader?.dispose(); writer?.dispose(); });

const onlyMatching = (): SavedWallComparisonSpec =>
  ({ modelId: MODEL, referenceVersionId: a.versionId, observedVersionId: b.versionId, wallIds: ["w-match"], tolerance: mm(10) });

it("reads exact registered revisions without editing and refuses to pair coincident different IDs", async () => {
  const request = jest.spyOn(reader, "request");
  const headBefore = await host.main.store.head();
  const versionsBefore = await host.registry.versions(MODEL);
  try {
    const spec = { ...onlyMatching(), wallIds: ["w-match", "w-reference-only", "w-observed-only", "w-fixed", "w-reused", "w-match", "not-saved"] };
    const receipt = await readSavedWallComparison(reader, spec);
    expect(receipt).toMatchObject({
      status: "compared", format: "mutinybim.saved-wall-comparison", formatVersion: 1, modelId: MODEL,
      scope: "supplied_native_wall_plan_centrelines", tolerance: mm(10), outsideTolerance: 1,
      reference: { versionId: a.versionId, name: "Design", revision: a.revision },
      observed: { versionId: b.versionId, name: "Observed model", revision: b.revision },
      basis: { crsCode: "DEMO:ORTHO", horizontalDatum: "Demo horizontal", verticalDatum: "Demo vertical", projectedUnit: "m", nativeGridScaleFactor: measure("ratio", 0.9999, "1") },
      rows: [
        { id: "not-saved", status: "absent_both" },
        { id: "w-fixed", status: "matched", geometry: "within_tolerance", delta: { centrelineLength: mm(0) } },
        { id: "w-match", status: "matched", geometry: "outside_tolerance", reference: { centrelineLength: mm(4000) }, observed: { centrelineLength: mm(4200) },
          delta: { centrelineLength: mm(200), startDisplacement: mm(0), endDisplacement: mm(200) } },
        { id: "w-observed-only", status: "observed_only", reference: { state: "absent" }, observed: { state: "present" } },
        { id: "w-reference-only", status: "reference_only", reference: { state: "present" }, observed: { state: "absent" } },
        { id: "w-reused", status: "ambiguous", reason: "record_continuity_unknown", reference: { recordVersion: 1 }, observed: { recordVersion: 1 } },
      ],
    });
    expect(JSON.parse(JSON.stringify(receipt))).toEqual(receipt);
    expect(request.mock.calls.map(([m]) => m)).toEqual([
      { type: "version_list" },
      { type: "state_at", revision: a.revision, ids: ["site", "w-match", "w-reference-only", "w-observed-only", "w-fixed", "w-reused", "not-saved"] },
      { type: "state_at", revision: b.revision, ids: ["site", "w-match", "w-reference-only", "w-observed-only", "w-fixed", "w-reused", "not-saved"] },
    ]);
    expect(await host.main.store.head()).toEqual(headBefore);
    expect(await host.registry.versions(MODEL)).toEqual(versionsBefore);
  } finally { request.mockRestore(); }
});

it("applies an inclusive caller-supplied reporting tolerance and checks the saved basis, not the live one", async () => {
  expect(await readSavedWallComparison(reader, { ...onlyMatching(), tolerance: mm(200) })).toMatchObject({
    status: "compared", outsideTolerance: 0, rows: [{ id: "w-match", geometry: "within_tolerance", delta: { centrelineLength: mm(200) } }],
  });
  expect(await readSavedWallComparison(reader, { ...onlyMatching(), referenceVersionId: b.versionId, observedVersionId: a.versionId })).toMatchObject({
    status: "compared", rows: [{ id: "w-match", status: "matched", delta: { centrelineLength: mm(-200) } }],
  });
  const shifted = await readSavedWallComparison(reader, { ...onlyMatching(), observedVersionId: differentBasis.versionId });
  expect(shifted).toMatchObject({ status: "not_checked", code: "basis_mismatch" });
  expect(shifted).not.toHaveProperty("rows");
  expect(await readSavedWallComparison(reader, { ...onlyMatching(), observedVersionId: unnamedBasis.versionId })).toMatchObject({ status: "not_checked", code: "basis_incomplete" });
});

function alter(transform: (message: BranchRequest, answer: BranchServerMessage) => BranchServerMessage) {
  return { confirmedModel: () => reader.confirmedModel(), async request(msg: BranchRequest) { return transform(msg, await reader.request(msg)); } };
}

it("separates omitted and ambiguous records from confirmed absence", async () => {
  const client = alter((msg, answer) => {
    if (msg.type !== "state_at" || answer.type !== "state_at_result" || answer.revision !== b.revision) return answer;
    const elements = { ...answer.elements };
    delete elements["w-fixed"];
    elements["w-match"] = answer.elements["w-observed-only"]!;
    const level = answer.elements["level"];
    if (!level) throw new Error("Missing level evidence.");
    elements["w-reference-only"] = { ...level, id: asElementId("w-reference-only") };
    return { ...answer, elements };
  });
  const result = await readSavedWallComparison(client, { ...onlyMatching(), wallIds: ["w-match", "w-fixed", "level", "w-observed-only", "w-reference-only"] });
  expect(result).toMatchObject({ status: "compared", rows: [
    { id: "level", status: "unsupported" },
    { id: "w-fixed", status: "unread", observed: { state: "unread", reason: "not_returned" } },
    { id: "w-match", status: "ambiguous", reason: "record_id_mismatch" },
    { id: "w-observed-only", status: "observed_only" },
    { id: "w-reference-only", status: "ambiguous", reason: "kind_changed" },
  ] });
});

it("does not compare an ambiguous registration or a reply for a different revision", async () => {
  let reads = 0;
  const duplicate = alter((msg, answer) => {
    if (msg.type === "state_at") reads++;
    return answer.type === "versions" ? { ...answer, versions: [...answer.versions, { ...b, modelId: "another-model" }] } : answer;
  });
  expect(await readSavedWallComparison(duplicate, onlyMatching())).toMatchObject({ status: "not_checked", code: "registration" });
  expect(reads).toBe(0);
  const wrongRevision = alter((_msg, answer) => answer.type === "state_at_result" && answer.revision === a.revision
    ? { ...answer, revision: b.revision }
    : answer);
  expect(await readSavedWallComparison(wrongRevision, onlyMatching())).toMatchObject({ status: "not_checked", code: "history" });
  expect(await readSavedWallComparison(reader, { ...onlyMatching(), modelId: "another-model" })).toMatchObject({ status: "not_checked", code: "connection" });
  expect(await readSavedWallComparison(reader, { ...onlyMatching(), tolerance: mm(-1) })).toMatchObject({ status: "not_checked", code: "tolerance" });
});
