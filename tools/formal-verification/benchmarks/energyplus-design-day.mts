// SPDX-License-Identifier: Apache-2.0
/** Opt-in benchmark. No download, hosted solver, or production run-store changes. */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { asElementId, asRevision, DEFAULT_SETTINGS, type Level, type ModelState, type Space } from "@permitzip/bim-kernel";
import { compileModelToEpJson, validateEpJsonDocument } from "@permitzip/bim-pack-thermal";
import { defaultExecFile, runEnergyPlusEpJson } from "../../../services/thermal-worker/src/runner.js";
import { assertNativeCompletion, inspectFile, OUTPUT_FILE, RELEASE, RUNTIME_BINARY, RUNTIME_FILE, sha256, verifyReceipt, type Anchor, type Artifact, type Receipt } from "./energyplus-receipt.mjs";

const localExec = { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 };

function syntheticModel(): ModelState {
  const level: Level = {
    id: asElementId("level"), name: "Pilot Level", kind: "level", elevationMm: 0, version: 1, authoredRev: {}, buildingStory: true,
  };
  const space: Space = {
    id: asElementId("space"), name: "Pilot Space", number: "1", levelId: level.id, kind: "space", version: 1, authoredRev: {},
    origin: { kind: "drawn" }, bounds: { kind: "outline", outline: [{ x: 0, y: 0 }, { x: 5500, y: 0 }, { x: 5500, y: 4200 }, { x: 0, y: 4200 }] },
    ceilingHeightMm: 3000, slabToSlabMm: 3000,
  };
  return {
    modelId: "synthetic-energyplus-receipt-pilot", revision: asRevision(1), elements: { [level.id]: level, [space.id]: space },
    connections: [], settings: DEFAULT_SETTINGS,
  };
}

async function assertArchive(archive: string): Promise<void> {
  const stat = await lstat(archive);
  assert(stat.isFile() && stat.size === RELEASE.assetSize, "wrong EnergyPlus release archive size");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  assert.equal(hash.digest("hex"), RELEASE.assetSha256, "unverified EnergyPlus release archive");
}

async function extractRuntime(archive: string, runtime: string): Promise<readonly string[]> {
  const { stdout } = await defaultExecFile("tar.exe", ["-tf", archive], localExec);
  const names = stdout.toString().split(/\r?\n/).flatMap((entry) => {
    if (!entry.startsWith(`${RELEASE.root}/`)) return [];
    const name = entry.slice(RELEASE.root.length + 1);
    return RUNTIME_FILE.test(name) ? [name] : [];
  }).sort();
  assert(names.length > 4 && names.length <= 64 && new Set(names.map((name) => name.toLowerCase())).size === names.length);
  assert(names.includes(RUNTIME_BINARY), "archive has no native solver executable");
  await defaultExecFile("tar.exe", ["-xf", archive, "-C", runtime, "--strip-components=1", ...names.map((name) => `${RELEASE.root}/${name}`)], localExec);
  return names;
}

export async function runDesignDay(archivePath: string, outputParent: string): Promise<{ directory: string; anchor: Anchor }> {
  assert.equal(`${process.platform}-${process.arch}`, RELEASE.platform, "this pilot is pinned to official Windows x64 EnergyPlus");
  const archive = resolve(archivePath);
  await assertArchive(archive);

  const runId = randomUUID();
  const directory = join(resolve(outputParent), runId);
  await mkdir(directory); // A receipt can never be written over an earlier run.
  const runtime = join(directory, "runtime"), output = join(directory, "output");
  await mkdir(runtime);
  await mkdir(output);
  const runtimeFiles = await extractRuntime(archive, runtime);
  await assertArchive(archive);
  const runtimeIdentity = async (): Promise<Artifact[]> => Promise.all(runtimeFiles.map(async (name) => (await inspectFile(join(runtime, name), name)).artifact));
  const runtimeBefore = await runtimeIdentity();
  assert(runtimeBefore.some((item) => item.path === RUNTIME_BINARY && item.size > 0));

  const model = syntheticModel();
  const snapshot = `${JSON.stringify(model, null, 2)}\n`;
  await writeFile(join(directory, "model.json"), snapshot, { flag: "wx" });
  const compiled = compileModelToEpJson(model);
  assert(validateEpJsonDocument(compiled.epJson).ok, "synthetic fixture did not compile to valid epJSON");
  assert.equal(compiled.counts.zones, 1, "unexpected synthetic fixture zone count");
  const binary = join(runtime, RUNTIME_BINARY);
  let observedVersion = "";
  let completedAt = "";
  let input: Artifact | undefined;
  const outputs: Artifact[] = [];
  const result = await runEnergyPlusEpJson({ epJson: compiled.epJson, options: { designDayOnly: true } }, {
    energyPlusBin: binary,
    tmpBaseDir: directory,
    execFileFn: async (file, args, opts) => {
      assert.equal(file, binary);
      if (args.length === 1 && args[0] === "--version") {
        const probe = await defaultExecFile(file, args, opts);
        observedVersion = probe.stdout.toString().trim();
        assert.equal(observedVersion, RELEASE.versionLine);
        return probe;
      }
      assert(opts.cwd, "native worker must use a private work directory");
      await assert.rejects(lstat(join(opts.cwd, "in.epw")), { code: "ENOENT" });
      assert.deepEqual(args, ["--design-day", "--output-directory", opts.cwd, "--output-prefix", "eplus", join(opts.cwd, "in.epJSON")]);
      const payload = await inspectFile(join(opts.cwd, "in.epJSON"), "in.epJSON");
      assert.equal(payload.bytes.toString("utf8"), compiled.jsonText, "actual native input differs from compiler bytes");
      const done = await defaultExecFile(file, args, opts); // Runs the official binary, no stub.
      completedAt = new Date().toISOString();
      assert.equal((await inspectFile(join(opts.cwd, "in.epJSON"), "in.epJSON")).artifact.sha256, payload.artifact.sha256);
      await writeFile(join(directory, "in.epJSON"), payload.bytes, { flag: "wx" });
      input = payload.artifact;
      for (const name of (await readdir(opts.cwd)).filter((name) => OUTPUT_FILE.test(name)).sort()) {
        const artifact = await inspectFile(join(opts.cwd, name), name);
        await writeFile(join(output, name), artifact.bytes, { flag: "wx" });
        outputs.push(artifact.artifact);
      }
      return done;
    },
  });
  assert(result.ok && result.exitCode === 0 && observedVersion && completedAt && input, result.error ?? "native worker did not report completed success");
  assert.equal(result.engineVersion, "26.1.0");
  assertNativeCompletion((await inspectFile(join(output, "eplusout.end"), "eplusout.end")).bytes.toString("utf8"),
    (await inspectFile(join(output, "eplusout.err"), "eplusout.err")).bytes.toString("utf8"));
  assert.deepEqual(await runtimeIdentity(), runtimeBefore, "native runtime changed during execution");

  const receipt: Receipt = {
    schema: "synthetic-energyplus-design-day-receipt/v1", runId,
    model: { id: model.modelId, revision: model.revision, snapshot: (await inspectFile(join(directory, "model.json"), "model.json")).artifact },
    input, mode: "design-day", weather: null,
    solver: { ...RELEASE, observedVersion, runtime: runtimeBefore },
    completion: { completedAt, exitCode: 0, outputs },
  };
  const bytes = `${JSON.stringify(receipt, null, 2)}\n`;
  const anchor = { runId, receiptSha256: sha256(bytes) };
  await writeFile(join(directory, "receipt.json"), bytes, { flag: "wx" });
  await verifyReceipt(directory, anchor);
  return { directory, anchor };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [action, ...args] = process.argv.slice(2);
  if (action === "run" && args.length === 2) {
    console.log(JSON.stringify(await runDesignDay(args[0]!, args[1]!), null, 2));
  } else if (action === "verify" && args.length === 3) {
    const receipt = await verifyReceipt(args[0]!, { runId: args[1]!, receiptSha256: args[2]! });
    console.log(`Verified ${receipt.runId} design-day completion by ${receipt.solver.observedVersion}`);
  } else {
    console.error("Run with run <official-Windows-zip> <existing-output-parent> or verify <run-directory> <trusted-run-id> <trusted-receipt-sha256>.");
    process.exitCode = 2;
  }
}
