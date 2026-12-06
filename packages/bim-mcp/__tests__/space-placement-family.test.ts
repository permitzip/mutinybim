/** @jest-environment node */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { asRevision, DEFAULT_SETTINGS, executeCommand, type Command, type ModelState } from "@permitzip/bim-kernel";
import { building, KIT_EXAMPLE_SOURCES, type PortableSpaceFamily, type SpaceFamilyExport, type SpaceFamilyLayoutReport } from "@permitzip/bim-script";
import { runScriptThroughCoreTools, type CoreToolRun } from "../src/examples";

const repoRoot = resolve(__dirname, "../../..");
const example = KIT_EXAMPLE_SOURCES["space-placement-family"]!;
const run = (saved: ModelState, source: string, values?: Record<string, string>, apply = false) =>
  runScriptThroughCoreTools(saved, source, { repoRoot, values, apply, acceptReports: true });
function output<T>(r: CoreToolRun, i: number): T {
  if (!r.ok) throw new Error(JSON.stringify({ stage: r.stage, preview: r.preview, checked: r.checked, applied: r.applied }));
  return (r.preview!.report as { value: T }[])[i]!.value;
}
function commit(model: ModelState, command: Command): ModelState {
  const result = executeCommand(model, command);
  if (!result.ok) throw new Error(result.error.message);
  return { ...result.model, revision: asRevision(model.revision + 1) };
}
const rect = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

test("exports only allowed versioned policy fields and refuses injected project evidence", () => {
  const neutral = { version: 1, engine: "rectangular-anchors-v1", anchorPattern: "corners-only", minimumRetainedSpaces: 1 } satisfies PortableSpaceFamily;
  const exported = building.packSpaceFamily(neutral);
  if (exported.state !== "exported") throw new Error(exported.reason);
  const reopened = building.readSpaceFamily(exported.serialized);
  expect(reopened).toEqual({ state: "read", format: "mutiny.room-placement-family.v1", definition: neutral, digest: exported.digest });
  const pasted = { ...neutral, roomId: "private-room", geometry: [{ x: 1, y: 7 }], privateNote: "private marker", approval: "trusted receipt" };
  expect(building.packSpaceFamily(pasted)).toMatchObject({ state: "refused" });
  expect(building.readSpaceFamily(exported.serialized.replace("corners-only", "center-cross"))).toMatchObject({ state: "refused" });
  const smuggled = { ...JSON.parse(exported.serialized), approvals: ["source-model-token"] };
  expect(building.readSpaceFamily(JSON.stringify(smuggled))).toMatchObject({ state: "refused" });
  expect(building.readSpaceFamily(exported.serialized.replace('"version":1', '"version":2'))).toMatchObject({ state: "refused" });
});

test("reopens the same family in another project and regenerates fresh guarded native options", async () => {
  const firstModel = createShowcaseDemoModel("private-source-model-marker");
  const source = await run(firstModel, example);
  const portable = output<SpaceFamilyExport>(source, 0), first = output<SpaceFamilyLayoutReport>(source, 1);
  if (portable.state !== "exported" || first.state !== "reviewed") throw new Error("Missing Showcase family review");
  expect(first.familyDigest).toEqual(portable.digest);
  expect(source.model).toEqual(firstModel);
  expect(portable.serialized).not.toMatch(/private-source-model|sp-102|sp-105|14200|applicationDigest|inputDigest/);
  const targetSource = example.replaceAll("L1", "work-floor").replaceAll("sp-102", "hold-zone-42").replaceAll("sp-105", "new-pack-42")
    .replace("point(14200, 6200), max: point(17200, 8800)", "point(0, 0), max: point(10000, 7000)");
  const empty: ModelState = { modelId: "different-service-project", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const level = commit(empty, { type: "create_level", levelId: "work-floor", name: "Service floor", elevationMm: 3200 });
  const target = commit(level, { type: "create_space", spaces: [
    { spaceId: "hold-zone-42", levelId: "work-floor", number: "01", name: "Retained utility bay", outline: rect(0, 0, 3000, 7000) },
    { spaceId: "new-pack-42", levelId: "work-floor", number: "02", name: "Portable test bay", outline: rect(3000, 2000, 2000, 2000) },
  ] });
  const dir = await mkdtemp(join(tmpdir(), "mutiny-placement-family-"));
  try {
    const file = join(dir, "neutral-policy.json");
    await writeFile(file, portable.serialized, { flag: "wx" });
    const capsule = (await readFile(file, "utf8")).trim();
    const reviewed = await run(target, targetSource, { family_capsule: capsule });
    const second = output<SpaceFamilyLayoutReport>(reviewed, 1);
    if (second.state !== "reviewed") throw new Error("Missing approved target geometry for review");
    expect(second).toMatchObject({ familyDigest: first.familyDigest, layout: { modelId: target.modelId, keptIds: ["hold-zone-42"],
      options: [{ id: "x3-y1" }, { id: "x3-y3" }], rejected: [{ id: "x1-y1" }, { id: "x1-y3" }] } });
    expect(second.applicationDigest).not.toEqual(first.applicationDigest);
    expect(reviewed.model).toEqual(target);
    expect(output(await run(target, targetSource, { family_capsule: capsule }), 1)).toEqual(second);
    const stale = await run(target, targetSource, { family_capsule: capsule, option_id: "x3-y3", application_digest: first.applicationDigest }, true);
    expect(output(stale, 1)).toMatchObject({ state: "refused", reason: expect.stringMatching(/fresh review/) });
    expect(stale.model).toEqual(target);
    const noHeld = await run(target, targetSource.replace('keepSpaceIds: ["hold-zone-42"]', "keepSpaceIds: []"), { family_capsule: capsule });
    expect(output(noHeld, 1)).toMatchObject({ state: "refused", reason: expect.stringMatching(/retained rooms/) });
    const selected = { family_capsule: capsule, option_id: "x3-y3", application_digest: second.applicationDigest };
    const preview = await run(target, targetSource, selected);
    expect(preview.preview!.status).toBe("previewed");
    expect(preview.model).toEqual(target);
    const applied = await run(target, targetSource, selected, true);
    expect(applied.applied).toMatchObject({ status: "saved" });
    expect(applied.model.elements["new-pack-42"]).toMatchObject({ bounds: { kind: "outline", outline: rect(8000, 5000, 2000, 2000) } });
    expect(applied.model.elements["hold-zone-42"]).toEqual(target.elements["hold-zone-42"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 120_000);
