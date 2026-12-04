/** @jest-environment node */
import path from "node:path";
import { DEFAULT_SETTINGS, asRevision, executeCommand, type Command, type FederationPlan, type ModelState, sha256HexOf, withUpgradePolicy } from "@permitzip/bim-kernel";
import { runMutiny, type MutinyIo } from "../src/cli";

const root = path.resolve("synthetic-federation-test");
const file = (name: string) => path.join(root, name);
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const parse = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));

function specimen(modelId: string, staged: boolean): ModelState {
  return withUpgradePolicy(() => true, () => {
    let head: ModelState = { modelId, revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const add = (command: Command) => {
      const result = executeCommand(head, command);
      if (!result.ok) throw new Error(result.error.message);
      head = result.model;
    };
    add({ type: "create_level", levelId: "ground", name: "Ground", elevationMm: 0 });
    add({ type: "create_element", kind: "wall", elementId: "wall", levelId: "ground", size: { thicknessMm: 200, heightMm: 2500 },
      placement: { kind: "line", start: { x: 1000, y: 0 }, end: { x: 4000, y: 0 } } });
    if (staged) {
      add({ type: "add_construction_stage", stageId: "fit-out", name: "Fit-out", plannedStart: "2027-01-03", plannedFinish: "2027-01-15" });
      add({ type: "set_construction_stage", elementIds: ["wall"], stageId: "fit-out" });
    }
    return head;
  });
}

function fixture() {
  const arch = specimen("synthetic-architecture", true);
  const other = specimen("synthetic-structure", false);
  const archBytes = encode(arch), otherBytes = encode(other);
  const plan: FederationPlan = { projectId: "coordination-test", frameId: "common-site", milestoneId: "concept", reviewedOn: "2027-01-18",
    sources: [
      { id: "arch", modelId: arch.modelId, revision: arch.revision, contentSha256: sha256HexOf(archBytes), discipline: "Architecture",
        registration: { coordinateSetupId: "survey-review-1", translationMm: [0, 0, 0], rotationDeg: 0 } },
      { id: "str", modelId: other.modelId, revision: other.revision, contentSha256: sha256HexOf(otherBytes), discipline: "Structure",
        registration: { coordinateSetupId: "survey-review-1", translationMm: [10000, 0, 0], rotationDeg: 90 } },
    ],
    members: [
      { id: "arch-wall", sourceId: "arch", elementId: "wall", state: "linked" },
      { id: "str-wall", sourceId: "str", elementId: "wall", state: "reviewed", reviewRef: "review-7" },
    ],
    activities: [
      { id: "finish", title: "Fit-out", memberIds: ["arch-wall"], start: "2027-01-03", finish: "2027-01-15" },
      { id: "shell", title: "Shell", memberIds: ["str-wall"], start: "2027-02-01", finish: "2027-02-10" },
    ],
    observations: [{ memberId: "str-wall", date: "2027-01-12", state: "in-progress", evidenceRef: "site-photo-receipt" }],
  };
  const disk = new Map<string, Uint8Array>([
    [file("plan.json"), encode(plan)], [file("sources.json"), encode({ arch: "a.model.json", str: "s.model.json" })],
    [file("a.model.json"), archBytes], [file("s.model.json"), otherBytes],
  ]);
  async function invoke(...argv: string[]) {
    let out = "", err = "";
    const io: MutinyIo = {
      repoRoot: root,
      readFile: async (name) => { const bytes = disk.get(name); if (!bytes) throw new Error("Missing file"); return bytes; },
      readFileIfExists: async (name) => disk.get(name) ?? null,
      writeFile: async (name, bytes) => { disk.set(name, bytes); },
      stdout: (s) => { out += s; }, stderr: (s) => { err += s; },
    };
    const code = await runMutiny(["coordinate", ...argv, "--json"], io);
    return { code, out, err };
  }
  async function preview() {
    const outcome = await invoke("preview", file("plan.json"), "--out", file("review.json"));
    expect(outcome).toMatchObject({ code: 0, err: "" });
    return JSON.parse(outcome.out).milestone as string;
  }
  async function frame(hash: string, mode = "coordination", name = "frame.glb", date = "2027-01-15") {
    return invoke("frame", file("review.json"), "--sources", file("sources.json"), "--date", date, "--mode", mode,
      "--confirm", hash, "--out", file(name));
  }
  return { disk, plan, invoke, preview, frame, archBytes, otherBytes };
}

function glbMetadata(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0, true)).toBe(0x46546c67);
  expect(view.getUint32(16, true)).toBe(0x4e4f534a);
  return parse(bytes.subarray(20, 20 + view.getUint32(12, true)));
}

describe("mutiny coordinate federation", () => {
  it("exports two actual native geometries into a shared millimetre frame with separate identities and original source bytes", async () => {
    const f = fixture();
    const hash = await f.preview();
    expect((await f.frame(hash)).code).toBe(0);
    const glb = f.disk.get(file("frame.glb"))!;
    const receipt = parse(f.disk.get(file("frame.glb.json"))!);
    expect(receipt).toMatchObject({ milestoneSha256: hash, glbSha256: sha256HexOf(glb), boundsMm: { min: [1000, -100, 0], max: [10100, 4000, 2500] } });
    expect(glbMetadata(glb).nodes.map((node: { extras: { mutinybimId: string } }) => node.extras.mutinybimId))
      .toEqual(["federation/arch-wall/0", "federation/str-wall/0"]);
    expect(receipt.rows.map((row: { member: { state: string } }) => row.member.state)).toEqual(["linked", "reviewed"]);
    expect(f.disk.get(file("a.model.json"))).toEqual(f.archBytes);
    expect(f.disk.get(file("s.model.json"))).toEqual(f.otherBytes);
    expect((await f.frame(hash)).err).toContain("already exists");
  });

  it("separates planned and observed geometry using the same reviewed snapshot and never guesses completion", async () => {
    const f = fixture();
    const hash = await f.preview();
    expect((await f.frame(hash, "planned", "plan.glb")).code).toBe(0);
    expect((await f.frame(hash, "observed", "observed.glb")).code).toBe(0);
    const planned = parse(f.disk.get(file("plan.glb.json"))!);
    const observed = parse(f.disk.get(file("observed.glb.json"))!);
    expect(planned.rows).toMatchObject([
      { geometry: "included", planned: "planned-complete", observed: "not-observed", evidence: null },
      { geometry: "outside-date-filter", planned: "planned-not-started", observed: "in-progress" },
    ]);
    expect(observed.rows).toMatchObject([
      { geometry: "outside-date-filter", observed: "not-observed" },
      { geometry: "included", observed: "in-progress", evidence: { evidenceRef: "site-photo-receipt" } },
    ]);
    expect((await f.frame(hash, "observed", "too-early.glb", "2027-01-11")).err).toContain("No geometry is visible");
    expect(f.disk.has(file("too-early.glb"))).toBe(false);
  });

  it("requires the exact reviewed plan and the exact pinned snapshots, distinguishing unavailable from changed bytes", async () => {
    const f = fixture();
    const hash = await f.preview();
    expect((await f.frame("0".repeat(64))).err).toMatch(/preview changed/i);
    f.disk.set(file("s.model.json"), encode({ ...parse(f.otherBytes), revision: 3 }));
    expect((await f.frame(hash)).err).toMatch(/saved source digest/i);
    expect(f.disk.has(file("frame.glb"))).toBe(false);
    f.disk.delete(file("s.model.json"));
    expect((await f.frame(hash)).code).toBe(0);
    expect(parse(f.disk.get(file("frame.glb.json"))!).rows).toMatchObject([
      { geometry: "included" }, { geometry: "source-unavailable", nodeIds: [] },
    ]);
  });

  it("offers planned activities from exact native construction stages while naming unread dates", async () => {
    const f = fixture();
    await f.preview();
    const r = await f.invoke("stages", file("review.json"), "--sources", file("sources.json"));
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toMatchObject({
      activities: [{ title: "Fit-out", memberIds: ["arch-wall"], start: "2027-01-03", finish: "2027-01-15" }],
      unread: [{ memberId: "str-wall" }],
    });
  });

  it("chains a more detailed milestone without transferring a stale review to a moved source", async () => {
    const f = fixture();
    const hash = await f.preview();
    const next = { ...f.plan, milestoneId: "detail", sources: f.plan.sources.map((source) => source.id === "str"
      ? { ...source, registration: { ...source.registration, translationMm: [12000, 0, 0] } } : source) };
    f.disk.set(file("detail-plan.json"), encode(next));
    const review = () => f.invoke("preview", file("detail-plan.json"), "--previous", file("review.json"), "--out", file("detail.json"));
    expect((await review()).err).toMatch(/earlier drawing or placement/i);
    f.disk.set(file("detail-plan.json"), encode({ ...next,
      members: next.members.map((member) => member.id === "str-wall" ? { ...member, state: "provisional", reviewRef: undefined } : member),
    }));
    expect((await review()).code).toBe(0);
    expect(parse(f.disk.get(file("detail.json"))!).previousSha256).toBe(hash);
  });
});
