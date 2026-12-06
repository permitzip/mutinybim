/** @jest-environment node */
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

test("the actual CLI prints candidates and an audience-scoped Markdown brief without reading or writing referenced files", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "mutiny-intake-cli-"));
  const cwd = resolve(__dirname, "../../..");
  const source = { id: "reference-not-a-path", revision: "02", sha256: `sha256:${"a".repeat(64)}` };
  const inventory = {
    project: "Synthetic workspace",
    inventory: [{ pin: source, name: "Synthetic editable", project: "Synthetic workspace", group: "editable", codeHint: "PLAN", opened: "complete" }],
    requirements: [{ id: "plan", label: "Approved plan", discipline: "structure", expectedKind: "editable", candidateCode: "PLAN" }],
    confirmations: [],
  };
  const board = join(tmp, "board.json"), brief = join(tmp, "brief.json");
  const run = (...args: string[]) => execFileSync(process.execPath, ["packages/bim-cli/bin/mutiny.mjs", "intake", ...args], { cwd, encoding: "utf8", timeout: 45_000 });
  try {
    const raw = JSON.stringify(inventory);
    await writeFile(board, raw);
    expect(JSON.parse(run("board", board, "--json")).requirements).toMatchObject([{ id: "plan", status: "candidate" }]);
    await writeFile(brief, JSON.stringify({
      intake: { ...inventory, confirmations: [{ requirementId: "plan", pin: source, reviewedBy: "Synthetic reviewer" }] },
      discipline: "structure", scope: ["Coordinate the opening"], permission: "preview-and-ask", decisions: [], importedInstructions: "truncated",
      facts: [{ id: "a", field: "Clearance", statement: "Use the reviewed opening.", discipline: "structure", basis: source, visibility: "discipline" },
        { id: "b", field: "Private", statement: "PRIVATE FIXTURE TEXT", discipline: "structure", basis: source, visibility: "internal" }],
    }));
    const markdown = run("brief", brief, "--markdown");
    expect(markdown).toContain("Use the reviewed opening.");
    expect(markdown).toContain("Unseen instructions were not reviewed.");
    expect(markdown).not.toContain("PRIVATE FIXTURE TEXT");
    expect((await readdir(tmp)).sort()).toEqual(["board.json", "brief.json"]);
    expect(await readFile(board, "utf8")).toBe(raw);
  } finally {
    if (/^mutiny-intake-cli-[a-zA-Z0-9]+$/.test(relative(tmpdir(), tmp))) await rm(tmp, { recursive: true, force: true });
  }
}, 120_000);
