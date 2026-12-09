/** @jest-environment node */
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

const repo = resolve(__dirname, "../../..");
const bin = "packages/bim-cli/bin/mutiny.mjs";

test("the real CLI scaffolds two fresh workspaces from the same reference without copying prior data", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "mutiny-template-"));
  const manifest = join(tmp, "reference.json"), sealedFile = join(tmp, "sealed.json");
  const a = join(tmp, "first"), b = join(tmp, "second");
  const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [bin, "template", ...args], { cwd: repo, encoding: "utf8", timeout: 45_000 }));
  try {
    await writeFile(manifest, JSON.stringify({
      scope: "reference-template", key: "fictional-reference", revision: "v1", name: "Synthetic workspace structure",
      methodRefs: [], phases: [{ id: "design", number: "01", name: "Design" }],
      disciplines: [{ id: "survey", name: "Survey", optional: true }, { id: "structure", name: "Structure", optional: false }],
      folders: [{ id: "survey", path: "01-survey", phaseId: "design", disciplineId: "survey" }, { id: "structure", path: "02-structure", phaseId: "design", disciplineId: "structure" }],
      deliverables: [
        { id: "survey", number: "S-001", phaseId: "design", disciplineId: "survey", folderId: "survey", kind: "report", review: "required" },
        { id: "structure", number: "S-002", phaseId: "design", disciplineId: "structure", folderId: "structure", kind: "drawing", review: "independent" },
      ],
      policy: { originalHandling: "link-original", modelWrites: "preview-and-approve", publishing: "manual-approval", draftDistribution: "by-audience" },
    }));
    await writeFile(sealedFile, JSON.stringify(run("seal", manifest)));
    expect(run("scaffold", sealedFile, "--project", "first", "--root", a)).toMatchObject({ status: "created", folders: 1 });
    const workspace = join(a, "workspace.json");
    const source = JSON.parse(await readFile(workspace, "utf8"));
    await writeFile(workspace, JSON.stringify({ ...source, geometry: ["fixture-wall"], credentials: { token: "fixture-private-value" } }));
    await writeFile(sealedFile, JSON.stringify(run("extract", workspace)));
    expect(run("scaffold", sealedFile, "--project", "second", "--optional", "survey", "--root", b)).toMatchObject({ status: "created", folders: 2 });
    const next = JSON.parse(await readFile(join(b, "workspace.json"), "utf8"));
    expect(next.deliverables.map((item: { number: string }) => item.number)).toEqual(source.deliverables.map((item: { number: string }) => item.number));
    expect((await readdir(a)).sort()).toEqual(["02-structure", "workspace.json"]);
    expect((await readdir(b)).sort()).toEqual(["01-survey", "02-structure", "workspace.json"]);
    expect(next.geometry).toBeUndefined();
    expect(next.credentials).toBeUndefined();
    expect(() => run("scaffold", sealedFile, "--project", "third", "--root", a)).toThrow(/already exists/);
    expect(JSON.parse(await readFile(workspace, "utf8")).credentials.token).toBe("fixture-private-value");
  } finally {
    if (/^mutiny-template-[a-zA-Z0-9]+$/.test(relative(tmpdir(), tmp))) await rm(tmp, { recursive: true, force: true });
  }
}, 120_000);
