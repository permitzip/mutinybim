/** @jest-environment node */
import { DEFAULT_SETTINGS, asRevision, layoutDesignOptionPair, type Command, type ModelState, type SavedVersion } from "@permitzip/bim-kernel";
import { measure } from "@permitzip/bim-units";
import { InMemoryBranchHost, readSavedDesignOptions, type SavedDesignOptionsSpec, type SyncClient } from "../src";
import { attach, avery, expectAnswer, jordan, settle, type Attached } from "./support/b8-branch-host";

const rect = (w: number, d: number, x = 0, y = 0) => [
  { x, y }, { x: x + w, y }, { x: x + w, y: y + d }, { x, y: y + d },
];
const pin = ({ versionId, revision }: SavedVersion) => ({ versionId, revision });
const save = async (client: SyncClient, name: string) => expectAnswer(await client.request({ type: "version_save", name }), "version_saved").version;
const post = async (attached: Attached, command: Command) => {
  const sent = attached.client.submit(command);
  if (!sent.ok) throw new Error(JSON.stringify(sent.error));
  await settle();
  if (attached.outcomes.at(-1)?.status !== "committed") throw new Error(JSON.stringify(attached.outcomes.at(-1)));
};

test.each([
  { modelId: "office-fitout", lockedArea: 4, plannedWidth: 3500, optionalLabel: "Studio" },
  { modelId: "service-depot", lockedArea: 6, plannedWidth: 4000, optionalLabel: "Receiving bay" },
])("compares genuine saved native options and detects a moved locked outline on $modelId", async ({ modelId, lockedArea, plannedWidth, optionalLabel }) => {
  const initial: ModelState = { modelId, revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const host = await InMemoryBranchHost.start(initial);
  const author = attach(host.main.hub, avery, "main-author", { modelId });
  const clients = [author.client];
  try {
    await settle();
    await post(author, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    await post(author, { type: "create_element", elementId: "shell", kind: "slab", levelId: "L1",
      placement: { kind: "area", outline: rect(10000, 8000) }, size: { thicknessMm: 200 } });
    await post(author, { type: "create_space", spaces: [
      { spaceId: "held", levelId: "L1", number: "01", name: "Hidden native record name", origin: { kind: "drawn" }, outline: rect(lockedArea * 500, 2000) },
      { spaceId: "flex", levelId: "L1", number: "02", name: optionalLabel, origin: { kind: "drawn" }, outline: rect(2500, 4000, 4000) },
    ] });
    const frozenBase = await save(author.client, "Frozen base");
    const seed = async (name: string) => {
      const { branch } = expectAnswer(await author.client.request({ type: "branch_create", name, fromRevision: frozenBase.revision }), "branch_saved");
      const served = await host.open(branch.modelId);
      if (!served) throw new Error("Missing option branch");
      const editor = attach(served.hub, avery, name + "-author", { modelId: branch.modelId });
      const reader = attach(served.hub, jordan, name + "-reader", { modelId: branch.modelId, canWrite: false });
      clients.push(editor.client, reader.client);
      await settle();
      return { branch, editor, reader };
    };
    const a = await seed("Flexible change"), b = await seed("Locked change");
    await post(a.editor, { type: "edit_space", spaceId: "flex", outline: rect(plannedWidth, 4000, 4000) });
    const aVersion = await save(a.editor.client, "First proposal");
    await post(a.editor, { type: "update_level", levelId: "L1", elevationMm: 150 });
    const raisedVersion = await save(a.editor.client, "Raised version");
    await post(b.editor, { type: "edit_space", spaceId: "held", outline: rect(lockedArea * 500, 2000, 150) });
    const bVersion = await save(b.editor.client, "Second proposal");
    // The branch head no longer matches A's saved version.
    await post(a.editor, { type: "edit_space", spaceId: "held", outline: rect(lockedArea * 500, 2000, 250) });
    const readers = new Map([[a.branch.modelId, a.reader.client], [b.branch.modelId, b.reader.client]]);
    const spec: SavedDesignOptionsSpec = { baseModelId: modelId, frozenBase: pin(frozenBase),
      brief: { title: "Native plan brief", sources: ["Synthetic brief rev A"], envelopeId: "shell", levelIds: ["L1"], program: [
        { id: "held", label: "Held outline", minimumArea: measure("area", lockedArea, "m2"), priority: "required", retainOutline: true },
        { id: "flex", label: optionalLabel, minimumArea: measure("area", 14, "m2"), priority: "preferred" },
      ] }, options: [
        { branchId: a.branch.branchId, title: "Flexible change", saved: pin(aVersion) },
        { branchId: b.branch.branchId, title: "Locked change", saved: pin(bVersion) },
      ] };
    const mainBefore = await host.main.store.head();
    const report = await readSavedDesignOptions(author.client, readers, spec);
    expect(report).toMatchObject({ state: "review", base: pin(frozenBase), briefDigest: expect.stringMatching(/^sha256:[a-f0-9]{64}$/), options: [
      { state: "reviewed", saved: pin(aVersion), comparison: { status: "compared", envelope: "retained", frame: "retained",
        program: [{ id: "held", status: "met", retained: "retained" }, { id: "flex", status: "met", deltaArea: { kind: "area", value: (plannedWidth - 2500) * 0.004 } }] } },
      { state: "reviewed", saved: pin(bVersion), comparison: { status: "blocked", envelope: "retained",
        program: [{ id: "held", retained: "changed" }, { id: "flex", status: "below_target" }] } },
    ] });
    expect(JSON.stringify(report)).not.toContain("Hidden native record name");
    if (report.state !== "review" || report.options[0]?.state !== "reviewed" || report.options[1]?.state !== "reviewed") {
      throw new Error("Missing verified outline evidence");
    }
    const pair = layoutDesignOptionPair(spec.brief, report.outlineEvidence, report.options[0].outlineEvidence, report.options[1].outlineEvidence);
    expect(pair).toMatchObject({ status: "laid_out", frames: [{ decision: "compared" }, { decision: "blocked" }] });
    if (pair.status !== "laid_out") throw new Error(pair.reason);
    pair.frames[0]!.outlines[0]!.points.forEach((point, i) => {
      expect(pair.frames[1]!.outlines[0]!.points[i]!.x - point.x).toBeCloseTo(275, 9);
      expect(pair.frames[1]!.outlines[0]!.points[i]!.y).toEqual(point.y);
    });
    const raised = await readSavedDesignOptions(author.client, readers, { ...spec,
      options: [{ ...spec.options[0]!, saved: pin(raisedVersion) }, spec.options[1]!],
    });
    expect(raised).toMatchObject({ options: [{ state: "reviewed", comparison: { status: "blocked", envelope: "changed",
      program: [{ id: "held", retained: "changed" }, { id: "flex" }] } }, { state: "reviewed" }] });
    const changedBrief = await readSavedDesignOptions(author.client, readers, { ...spec, brief: { ...spec.brief, sources: ["Synthetic brief rev B"] } });
    expect(changedBrief).toMatchObject({ state: "review" });
    expect("briefDigest" in changedBrief && changedBrief.briefDigest).not.toEqual("briefDigest" in report && report.briefDigest);
    expect(await host.main.store.head()).toEqual(mainBefore);
    const unauthorized = await readSavedDesignOptions(author.client, new Map([[a.branch.modelId, b.reader.client]]), spec);
    expect(unauthorized).toMatchObject({ options: [{ state: "not_reviewed" }, { state: "not_reviewed" }] });
    const stale = await readSavedDesignOptions(author.client, readers, { ...spec, frozenBase: { ...pin(frozenBase), revision: 0 } });
    expect(stale).toMatchObject({ state: "not_reviewed" });
  } finally {
    clients.forEach((client) => client.dispose());
  }
});
