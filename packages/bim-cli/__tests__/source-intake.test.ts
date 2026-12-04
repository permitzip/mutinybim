/** @jest-environment node */
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runLocalSourceIntake } from "../src/source-intake";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const option = (...entries: readonly [string, string][]) => new Map(entries);
const approval = (answer: unknown): string => (answer as { approval: string }).approval;
const receipt = (answer: unknown): string => (answer as { receipt: string }).receipt;

describe("private local source intake", () => {
  let base: string;
  let manifest: string;
  const file = (name: string) => path.join(base, name);
  const call = (action: string, opts = option()) => runLocalSourceIntake(action, manifest, opts);
  const original = "synthetic field note";
  const drawing = "synthetic drawing bytes";
  const sentinel = "synthetic source identity v1";
  const contents = () => ({
    projectId: "test-project", store: "private",
    mounts: [{ id: "survey", sentinel: { path: "identity.txt", sha256: hash(sentinel) },
      candidates: [{ id: "old", root: "old" }, { id: "new", root: "new", readOnly: true },
        { id: "wrong", root: "wrong" }, { id: "missing", root: "missing" }],
      files: [{ id: "sheet", path: "Original drawing.dxf", sha256: hash(drawing) },
        { id: "note", path: "Original note.txt", sha256: hash(original) }] }],
    requests: [
      { id: "one", mountId: "survey", fileId: "sheet", destination: "Drawings/Issued.dxf", transfer: "copy" },
      { id: "two", mountId: "survey", fileId: "note", destination: "Drawings/Notes.txt", transfer: "link" },
      { id: "three", mountId: "survey", fileId: "note", destination: "Hold/Clash.txt", transfer: "link" },
      { id: "four", mountId: "survey", fileId: "note", destination: "HOLD/clash.TXT", transfer: "copy" },
    ],
  });

  beforeEach(async () => {
    base = await mkdtemp(path.join(await realpath(tmpdir()), "mutiny-source-intake-"));
    manifest = file("manifest.json");
    for (const dir of ["new", "wrong", "missing", "private"]) await mkdir(file(dir));
    await writeFile(file("new/identity.txt"), sentinel);
    await writeFile(file("new/Original drawing.dxf"), drawing);
    await writeFile(file("new/Original note.txt"), original);
    await writeFile(file("missing/identity.txt"), sentinel);
    await writeFile(file("wrong/identity.txt"), "not this source");
    await writeFile(manifest, JSON.stringify(contents()));
  });

  afterEach(async () => {
    const root = await realpath(tmpdir());
    if (path.dirname(base) === root && path.basename(base).startsWith("mutiny-source-intake-")) await rm(base, { recursive: true, force: true });
  });

  it("finds exactly one verified read-only root and records only conflict-free aliases after exact approval", async () => {
    const health = await call("health");
    expect(health).toMatchObject({ mounts: [{ status: "read-only", candidateId: "new", candidates: [
      { id: "old", status: "disconnected" }, { id: "new", status: "read-only" },
      { id: "wrong", status: "wrong" }, { id: "missing", status: "missing" },
    ] }] });
    const preview = await call("preview");
    expect(preview).toMatchObject({ status: "partial", rows: [
      { status: "ready" }, { status: "ready" }, { status: "collision" }, { status: "collision" },
    ] });
    expect(JSON.stringify(preview)).not.toMatch(/Original|private\b|\bidentity\.txt\b/);
    expect(await readdir(file("private"))).toEqual([]);
    await expect(call("apply", option(["approve-digest", "not-the-preview"]))).rejects.toThrow("exact digest");
    expect(await readdir(file("private"))).toEqual([]);
    const applied = await call("apply", option(["approve-digest", approval(preview)]));
    expect(applied).toMatchObject({ status: "recorded-partial", rows: [
      { status: "recorded" }, { status: "recorded" }, { status: "collision" }, { status: "collision" },
    ] });
    expect((await readFile(file(`private/objects/${hash(drawing)}`))).toString()).toBe(drawing);
    expect(await readdir(file("private/objects"))).toEqual([hash(drawing)]);
    expect((await readdir(file("new"))).sort()).toEqual(["Original drawing.dxf", "Original note.txt", "identity.txt"]);
    expect(await call("verify", option(["alias", "drawings/notes.txt"]))).toMatchObject({ status: "verified", transfer: "link" });
    const history = await call("history");
    expect(JSON.stringify(history)).not.toContain("Original");
    const raw = await readFile(file("private/receipts/000001.json"), "utf8");
    expect(raw).toContain("Original drawing.dxf");
    expect(raw).toContain("Original note.txt");

    const undo = await call("undo-preview", option(["receipt", receipt(applied)]));
    expect(undo).toMatchObject({ rows: [{ status: "ready" }, { status: "ready" }] });
    await expect(call("undo", option(["receipt", receipt(applied)], ["approve-digest", approval(preview)]))).rejects.toThrow("exact digest");
    await expect(call("undo", option(["receipt", receipt(applied)], ["approve-digest", approval(undo)]))).resolves.toMatchObject({ status: "reversed-aliases" });
    expect(await call("history")).toMatchObject({ aliases: [], receipts: [{ kind: "apply" }, { kind: "undo", reverses: receipt(applied) }] });
    expect(await readFile(file("private/receipts/000001.json"), "utf8")).toBe(raw);
    expect((await readFile(file(`private/objects/${hash(drawing)}`))).toString()).toBe(drawing);
    expect((await readFile(file("new/Original note.txt"))).toString()).toBe(original);
  });

  it("aborts the whole approved batch when an original changes", async () => {
    const preview = await call("preview");
    await writeFile(file("new/Original note.txt"), "different bytes after review");
    expect(await call("health")).toMatchObject({ mounts: [{ status: "wrong" }] });
    await expect(call("apply", option(["approve-digest", approval(preview)]))).rejects.toThrow("exact digest");
    expect(await readdir(file("private"))).toEqual([]);
    expect((await readFile(file("new/Original drawing.dxf"))).toString()).toBe(drawing);
  });

  it("refuses ambiguity and accepts a renamed root only after a new review with identical pins", async () => {
    const first = await call("preview");
    await call("apply", option(["approve-digest", approval(first)]));
    await rename(file("new"), file("renamed"));
    expect(await call("verify", option(["alias", "Drawings/Notes.txt"]))).toMatchObject({ status: "stale" });
    const next = contents();
    next.mounts[0]!.candidates.push({ id: "renamed", root: "renamed", readOnly: true });
    await mkdir(file("mirror"));
    await writeFile(file("mirror/identity.txt"), sentinel);
    await writeFile(file("mirror/Original drawing.dxf"), drawing);
    await writeFile(file("mirror/Original note.txt"), original);
    const ambiguous = structuredClone(next);
    ambiguous.mounts[0]!.candidates.push({ id: "mirror", root: "mirror", readOnly: false });
    await writeFile(manifest, JSON.stringify(ambiguous));
    expect(await call("health")).toMatchObject({ mounts: [{ status: "ambiguous" }], bindingChanges: [] });
    await writeFile(manifest, JSON.stringify(next));
    const relink = await call("preview");
    expect(relink).toMatchObject({ status: "blocked", bindingChanges: [{ id: "survey", candidateId: "renamed" }] });
    expect(await call("apply", option(["approve-digest", approval(relink)]))).toMatchObject({ status: "recorded-partial" });
    expect(await call("verify", option(["alias", "Drawings/Notes.txt"]))).toMatchObject({ status: "verified" });
    // A changed identity cannot silently replace a bound logical source, even
    // if the replacement manifest would otherwise look completely consistent.
    next.mounts[0]!.sentinel.sha256 = hash("different source");
    await writeFile(file("renamed/identity.txt"), "different source");
    await writeFile(manifest, JSON.stringify(next));
    expect(await call("health")).toMatchObject({ identityChanged: ["survey"], bindingChanges: [] });
  });

  it("does not put the private destination or writes inside the source roots", async () => {
    const config = contents();
    config.store = "new/inside";
    await mkdir(file(config.store));
    await writeFile(manifest, JSON.stringify(config));
    await expect(call("preview")).rejects.toThrow("outside every configured source root");
    expect(await readdir(file(config.store))).toEqual([]);
  });
});
