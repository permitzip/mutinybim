// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { pack, replay } from "./handoff.mjs";

const sample = fileURLToPath(new URL("examples/service-bay/", import.meta.url));
const runtime = process.env.HANDOFF_TEST_RUNTIME;
const fresh = () => mkdtemp(join(tmpdir(), "mutiny-model-handoff-test-"));
const dispose = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

async function copyFixture(dir, adjust = (spec) => spec) {
  await mkdir(dir);
  const spec = JSON.parse(await readFile(join(sample, "handoff.json"), "utf8"));
  await writeFile(join(dir, "handoff.json"), JSON.stringify(adjust(spec)));
  for (const name of ["generator.ts", "values.json"]) await writeFile(join(dir, name), await readFile(join(sample, name)));
}

test("packs only the named ordinary sources, locks exact hashes and preserves the source", async () => {
  const scratch = await fresh();
  try {
    const source = join(scratch, "source"), bundle = join(scratch, "bundle");
    await copyFixture(source);
    await writeFile(join(source, "unlisted.txt"), "A synthetic extra");
    const spec = await pack(source, bundle);
    assert.deepEqual((await readdir(bundle)).sort(), ["generator.ts", "manifest.json", "replay.mjs", "values.json"]);
    assert.deepEqual(await readFile(join(source, "generator.ts")), await readFile(join(bundle, "generator.ts")));
    assert.match(spec.files["generator.ts"], /^sha256:[0-9a-f]{64}$/u);
    await assert.rejects(pack(source, bundle), { code: "EEXIST" });
    await assert.rejects(pack(source, join(source, "nested")), /outside the source/u);
    await writeFile(join(bundle, "values.json"), "{}");
    await assert.rejects(replay(bundle, scratch, join(scratch, "out")), /pinned source values.json changed/u);
  } finally { await dispose(scratch); }
});

test("refuses a link and unknown manifest configuration before running any generator", async () => {
  const scratch = await fresh();
  try {
    const source = join(scratch, "source");
    await copyFixture(source, (spec) => ({ ...spec, undocumented: true }));
    await assert.rejects(pack(source, join(scratch, "out")), /Pin a full Mutiny revision/u);
    if (process.platform !== "win32") {
      const linkSource = join(scratch, "link-source");
      await mkdir(linkSource);
      for (const name of ["handoff.json", "generator.ts"]) await writeFile(join(linkSource, name), await readFile(join(sample, name)));
      await symlink(join(sample, "values.json"), join(linkSource, "values.json"));
      await assert.rejects(pack(linkSource, join(scratch, "out")), /ordinary input/u);
    }
  } finally { await dispose(scratch); }
});

test("rebuilds the synthetic service bay in two clean folders, independently reads the IFC and refuses a false schema", {
  skip: !runtime, timeout: 240_000,
}, async () => {
  const scratch = await fresh();
  try {
    const bundle = join(scratch, "bundle"), out = join(scratch, "out");
    await pack(sample, bundle);
    const receipt = await replay(bundle, runtime, out);
    assert.equal(receipt.outputs[0].file, "service-bay.model.json");
    assert.equal(receipt.outputs[1].byteIdentical, true);
    assert.equal(receipt.outputs[1].entities.IFCRELVOIDSELEMENT, 1);
    assert.equal(receipt.outputs[1].entities.IFCRELFILLSELEMENT, 1);
    assert.deepEqual((await readdir(out)).sort(), ["receipt.json", "service-bay.ifc", "service-bay.model.json"]);
    assert(!JSON.stringify(receipt).includes(scratch));
    const raw = JSON.parse(await readFile(join(out, "service-bay.model.json")));
    assert.equal(raw.elements.platform.elevationMm, 250);
    assert.equal(raw.elements["service-wall-1"].end.x, 6000);
    assert.equal(raw.elements["access-door"].hostId, "service-wall-1");
    // The pinned sample runtime exports IFC4X3. Changing only the expected
    // schema is insufficient even if an old CLI ignores the schema flag.
    const source = join(scratch, "bad-schema"), bad = join(scratch, "bad-bundle");
    await copyFixture(source, (spec) => ({ ...spec, export: { ...spec.export, schema: "IFC4" } }));
    await pack(source, bad);
    await assert.rejects(replay(bad, runtime, join(scratch, "bad-output")), /requested IFC schema|IFC exchange export/u);
    await assert.rejects(readdir(join(scratch, "bad-output")), { code: "ENOENT" });
  } finally { await dispose(scratch); }
});
