/** @jest-environment node */
import { asRevision, DEFAULT_SETTINGS, type Command, type ModelState, type SavedVersion } from "@permitzip/bim-kernel";
import { InMemoryBranchHost, readSavedOptionSheet, type SyncClient } from "../src";
import { attach, avery, expectAnswer, jordan, settle, type Attached } from "./support/b8-branch-host";

const pin = ({ versionId, revision }: SavedVersion) => ({ versionId, revision });
const save = async (client: SyncClient, name: string) => pin(expectAnswer(await client.request({ type: "version_save", name }), "version_saved").version);
const post = async (attached: Attached, command: Command) => {
  const sent = attached.client.submit(command);
  if (!sent.ok) throw new Error(JSON.stringify(sent.error));
  await settle();
  expect(attached.outcomes.at(-1)?.status).toBe("committed");
};

test("one exact saved branch sheet reopens after later model changes and an authority restart", async () => {
  const initial: ModelState = { modelId: "option-drawings", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const host = await InMemoryBranchHost.start(initial);
  const main = attach(host.main.hub, avery, "main", { modelId: initial.modelId });
  const clients = [main.client];
  try {
    await settle();
    await post(main, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    const { branch } = expectAnswer(await main.client.request({ type: "branch_create", name: "Option A" }), "branch_saved");
    const served = await host.open(branch.modelId);
    if (!served) throw new Error("Branch not served");
    const editor = attach(served.hub, avery, "editor", { modelId: branch.modelId });
    clients.push(editor.client);
    await settle();
    const option = await save(editor.client, "Reviewed space layout");
    await post(editor, { type: "create_sheet", sheetId: "option-a", name: "Option A review", number: "O-101" });
    const views = [{ viewId: "plan-a", viewportId: "vp-plan" }, { viewId: "south-a", viewportId: "vp-south" }];
    await post(editor, { type: "create_view", viewId: "plan-a", name: "Old option plan", viewType: "floor_plan", props: { level: "L1", scale: 75 } });
    await post(editor, { type: "create_view", viewId: "south-a", name: "Old option elevation", viewType: "elevation", props: { level: "L1", scale: 75, section: { start: { x: 0, y: 0 }, end: { x: 8000, y: 0 }, direction: 1, depthMm: 7000 } } });
    for (const [i, row] of views.entries()) {
      await post(editor, { type: "place_viewport", ...row, sheetId: "option-a", center: { x: 150 + 250 * i, y: 200 }, scale: 75 });
    }
    const documented = await save(editor.client, "Documented review");
    const spec = { modelId: branch.modelId, option, documented, views, sheetId: "option-a" };
    const report = await readSavedOptionSheet(editor.client, spec);
    expect(report).toMatchObject({ state: "read", option, documented, sheet: { title: "Option A review", number: "O-101" },
      views: [{ name: "Old option plan", viewType: "floor_plan", center: { x: 150, y: 200 } },
        { name: "Old option elevation", viewType: "elevation", center: { x: 400, y: 200 } }] });
    await post(editor, { type: "set_sheet_properties", sheetId: "option-a", name: "Live renamed sheet" });
    await post(editor, { type: "update_level", levelId: "L1", elevationMm: 150 });
    const later = await save(editor.client, "Renamed and modified live layout");
    expect(editor.client.confirmedModel()?.elements["option-a"]).toMatchObject({ title: "Live renamed sheet" });
    const restarted = await InMemoryBranchHost.start(initial, {}, null, {}, await host.snapshot());
    const fresh = await restarted.open(branch.modelId);
    if (!fresh) throw new Error("could not restore historical option");
    const reader = attach(fresh.hub, jordan, "reopened", { modelId: branch.modelId, canWrite: false });
    clients.push(reader.client);
    await settle();
    expect(await readSavedOptionSheet(reader.client, spec)).toEqual(report);
    expect(await readSavedOptionSheet(reader.client, { ...spec, documented: later })).toMatchObject({ state: "not_available", reason: expect.stringMatching(/may change/) });
    expect(await readSavedOptionSheet(reader.client, { ...spec, option: { ...option, revision: option.revision + 1 } })).toMatchObject({ state: "not_available", reason: expect.stringMatching(/matched exactly/) });
    const crossed = [{ viewId: views[0]!.viewId, viewportId: views[1]!.viewportId }, { viewId: views[1]!.viewId, viewportId: views[0]!.viewportId }];
    expect(await readSavedOptionSheet(reader.client, { ...spec, views: crossed })).toMatchObject({ state: "not_available", reason: expect.stringMatching(/does not match/) });
    expect(await readSavedOptionSheet(main.client, spec)).toMatchObject({ state: "not_available" });
    expect(await readSavedOptionSheet(reader.client, { ...spec, views: [views[0]!] })).toMatchObject({ state: "not_available" });
  } finally { clients.forEach((client) => client.dispose()); }
});
