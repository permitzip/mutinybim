/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalBytes, payloadDigest } from "@permitzip/bim-kernel";
import { PDFDocument } from "pdf-lib";

async function sheet(words: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.addPage([340, 140]).drawText(words, { x: 10, y: 30 });
  return pdf.save();
}

it("reopens exactly the reviewed original PDFs for two disciplines and refuses stale scope without exposing sensitive text", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mutiny-handoff-test-"));
  const cases = {
    arch: await sheet("Synthetic architectural plan"),
    structure: await sheet("Synthetic structure plan"),
    restricted: await sheet("Private cost: RED FOX 12345"),
    internal: await sheet("Internal note: GREEN BIRD SECRET"),
  };
  try {
    for (const [id, bytes] of Object.entries(cases)) writeFileSync(join(dir, `${id}.pdf`), bytes);
    // Load the real PDF engines in a native node process, as the CLI does.
    const runner = `
      import { readFile } from "node:fs/promises";
      import { join } from "node:path";
      import { runMutiny } from ${JSON.stringify(pathToFileURL(resolve("packages/bim-cli/src/cli.ts")).href)};
      import { payloadDigest, canonicalBytes } from "@permitzip/bim-kernel";
      import { drawings } from "@permitzip/bim-mcp-packs";
      const dir = ${JSON.stringify(dir)};
      const disk = new Map(await Promise.all(["arch", "structure", "restricted", "internal"].map(async (name) =>
        [name + ".pdf", new Uint8Array(await readFile(join(dir, name + ".pdf")))])));
      const rules = [{ id: "private-cost-token", category: "private_price", phrase: "RED FOX 12345", audiences: ["submission"] }];
      disk.set("rules.json", canonicalBytes(rules));
      const pin = (id, name) => ({ id, sha256: payloadDigest(disk.get(name)), kind: "pdf", bytes: disk.get(name) });
      const group = async (id, file) => {
        const review = await drawings.preflightAudiencePackage({ audience: "submission", rules, files: [file] });
        return { id, reviewedPreflightDigest: review.digest, pdfs: [{ id: file.id, sha256: file.sha256 }] };
      };
      const arch = await group("architecture", pin("A-101", "arch.pdf"));
      const structure = await group("structure", pin("S-101", "structure.pdf"));
      const original = { schema: "frozen-discipline-handoff/v1", audience: "submission", disciplines: [arch, structure] };
      let writes = 0;
      const files = ["A-101", "arch.pdf", "S-101", "structure.pdf"];
      async function invoke(manifest = original, opts = {}) {
        let out = "", err = "";
        const reads = [];
        const bytes = canonicalBytes(manifest);
        disk.set("manifest.json", bytes);
        const io = { repoRoot: "not-used", readFile: async () => { throw new Error("Unscoped read"); },
          readFileIfExists: async (name) => { reads.push(name); return disk.get(name) ?? null; },
          writeFile: async () => { writes++; }, writeNewFile: async () => { writes++; return false; },
          stdout: (text) => { out += text; }, stderr: (text) => { err += text; } };
        const code = await runMutiny(["handoff", "verify", "manifest.json", "--approval", opts.approval ?? payloadDigest(bytes),
          "--rules", opts.rules ?? "rules.json", ...opts.files ?? files, "--json"], io);
        return { code, out, err, reads };
      }
      const verified = await invoke();
      const frozenPin = payloadDigest(canonicalBytes(original));
      const changedAudience = await invoke({ ...original, audience: "owner" });
      const modifiedManifest = await invoke({ ...original, audience: "owner" }, { approval: frozenPin });
      const wrongPdf = await invoke(original, { files: ["A-101", "arch.pdf", "S-101", "restricted.pdf"] });
      const dirty = await group("structure", pin("S-101", "restricted.pdf"));
      const sensitive = await invoke({ ...original, disciplines: [arch, dirty] }, { files: ["A-101", "arch.pdf", "S-101", "restricted.pdf"] });
      const notes = await group("structure", pin("S-101", "internal.pdf"));
      const internal = await invoke({ ...original, disciplines: [arch, notes] }, { files: ["A-101", "arch.pdf", "S-101", "internal.pdf"] });
      disk.set("changed-rules.json", canonicalBytes(rules.map((rule) => ({ ...rule, phrase: "changed policy" }))));
      const changedPolicy = await invoke(original, { rules: "changed-rules.json" });
      const extra = await invoke(original, { files: [...files, "PRIVATE", "restricted.pdf"] });
      const metadata = await invoke({ ...original, file: "do-not-read.txt" });
      process.stdout.write(JSON.stringify({ verified, changedAudience, modifiedManifest, wrongPdf, sensitive, internal, changedPolicy, extra, metadata, writes }));
    `;
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", runner], { cwd: resolve("."), encoding: "utf8", timeout: 70_000 });
    expect(result.error).toBeUndefined();
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    const data = JSON.parse(result.stdout);
    const { digest, ...body } = JSON.parse(data.verified.out);
    expect(digest).toEqual(payloadDigest(canonicalBytes(body)));
    expect(body).toMatchObject({
      status: "verified_not_delivered", audience: "submission", scope: "reviewed_exact_bytes_and_supported_pdf_surfaces",
      disciplines: [{ id: "architecture", pdfs: [{ id: "A-101", sha256: payloadDigest(cases.arch) }] },
        { id: "structure", pdfs: [{ id: "S-101", sha256: payloadDigest(cases.structure) }] }],
    });
    expect(data.verified.reads).toEqual(["manifest.json", "rules.json", "arch.pdf", "structure.pdf"]);
    for (const key of ["changedAudience", "modifiedManifest", "wrongPdf", "sensitive", "internal", "changedPolicy", "extra", "metadata"]) {
      expect(data[key]).toMatchObject({ code: 1, out: "" });
    }
    expect(data.modifiedManifest.reads).toEqual(["manifest.json", "rules.json"]);
    expect(data.metadata.reads).not.toContain("do-not-read.txt");
    expect(data.extra.reads).not.toContain("restricted.pdf");
    expect(data.sensitive.err).toContain("private_price");
    expect(data.internal.err).toContain("internal_note");
    expect(JSON.stringify(data)).not.toContain("RED FOX 12345");
    expect(JSON.stringify(data)).not.toContain("GREEN BIRD SECRET");
    expect(data.writes).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 90_000);
