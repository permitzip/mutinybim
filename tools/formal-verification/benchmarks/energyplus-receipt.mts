// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const root = "EnergyPlus-26.1.0-6f2e40d102-Windows-x86_64";
export const RELEASE = Object.freeze({
  versionLine: "EnergyPlus, Version 26.1.0-6f2e40d102",
  archive: `${root}.zip`,
  root,
  assetSize: 242356526,
  assetSha256: "0bb6932d277eed62f996b625f37c533b8c35f9af0c53710d961d8442fc4e70b3",
  url: `https://github.com/NatLabRockies/EnergyPlus/releases/download/v26.1.0/${root}.zip`,
  platform: "win32-x64",
});

export const sha256 = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");
const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{64}$/;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
export const RUNTIME_BINARY = "energyplus.exe";
export const RUNTIME_FILE = /^(?:[a-z0-9+_.-]+[.](?:dll|idd|epjson)|energyplus[.]exe)$/i;
export const OUTPUT_FILE = /^eplus[a-z0-9_.-]+$/i;

export interface Artifact {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

export interface Receipt {
  readonly schema: "synthetic-energyplus-design-day-receipt/v1";
  readonly runId: string;
  readonly model: { readonly id: string; readonly revision: number; readonly snapshot: Artifact };
  readonly input: Artifact;
  readonly mode: "design-day";
  readonly weather: null;
  readonly solver: typeof RELEASE & { readonly runtime: readonly Artifact[]; readonly observedVersion: string };
  readonly completion: { readonly completedAt: string; readonly exitCode: 0; readonly outputs: readonly Artifact[] };
}

export interface Anchor {
  readonly runId: string;
  readonly receiptSha256: string;
}

export async function inspectFile(path: string, label: string): Promise<{ bytes: Buffer; artifact: Artifact }> {
  const stat = await lstat(path);
  assert(stat.isFile() && stat.size <= MAX_FILE_BYTES, `not a bounded regular file: ${label}`);
  const bytes = await readFile(path);
  assert.equal(bytes.length, stat.size, `file size changed: ${label}`);
  return { bytes, artifact: { path: label, size: bytes.length, sha256: sha256(bytes) } };
}

export function assertNativeCompletion(end: string, err: string): void {
  const success = /EnergyPlus Completed Successfully--\s*\d+ Warning(?:s)?;\s*0 Severe Error(?:s)?;/i;
  assert(success.test(end) && success.test(err), "missing native completion with zero severe errors");
  assert(err.split(/\r?\n/, 1)[0]?.includes(RELEASE.versionLine), "solver log version does not match release build");
}

export async function verifyReceipt(directory: string, expected: Anchor): Promise<Receipt> {
  assert(ID.test(expected.runId) && SHA.test(expected.receiptSha256), "supply an independently trusted run ID and receipt SHA-256");
  const { bytes, artifact } = await inspectFile(join(directory, "receipt.json"), "receipt.json");
  assert.equal(artifact.sha256, expected.receiptSha256, "receipt digest mismatch");
  const receipt = JSON.parse(bytes.toString("utf8")) as Receipt;
  assert.equal(receipt.schema, "synthetic-energyplus-design-day-receipt/v1");
  assert.equal(receipt.runId, expected.runId, "run ID mismatch");
  assert.equal(receipt.mode, "design-day");
  assert.equal(receipt.weather, null, "design-day pilot must not use an EPW");
  for (const field of Object.keys(RELEASE) as (keyof typeof RELEASE)[]) assert.equal(receipt.solver[field], RELEASE[field]);
  assert.equal(receipt.solver.observedVersion, RELEASE.versionLine);
  assert.equal(receipt.completion.exitCode, 0);
  assert.equal(new Date(receipt.completion.completedAt).toISOString(), receipt.completion.completedAt);

  const used = new Set<string>();
  const verify = async (item: Artifact, folder: string, validate: (name: string) => boolean): Promise<Buffer> => {
    assert(validate(item.path) && !used.has(`${folder}/${item.path.toLowerCase()}`), "unexpected or duplicate artifact path");
    used.add(`${folder}/${item.path.toLowerCase()}`);
    const actual = await inspectFile(join(directory, folder, item.path), item.path);
    assert.deepEqual(actual.artifact, item, `artifact mismatch: ${item.path}`);
    return actual.bytes;
  };
  const snapshot = await verify(receipt.model.snapshot, "", (name) => name === "model.json");
  const { modelId, revision } = JSON.parse(snapshot.toString("utf8")) as { modelId: string; revision: number };
  assert.equal(modelId, receipt.model.id);
  assert.equal(revision, receipt.model.revision);
  assert(Number.isSafeInteger(revision) && revision >= 0);
  await verify(receipt.input, "", (name) => name === "in.epJSON");
  const checkManifest = async (folder: string, entries: readonly Artifact[]): Promise<void> => {
    assert.deepEqual((await readdir(join(directory, folder))).sort(), entries.map((item) => item.path).sort(), `untracked or missing ${folder} artifact`);
  };
  await checkManifest("runtime", receipt.solver.runtime);
  await checkManifest("output", receipt.completion.outputs);
  for (const item of receipt.solver.runtime) await verify(item, "runtime", (name) => RUNTIME_FILE.test(name));
  for (const name of [RUNTIME_BINARY, "energyplusapi.dll", "Energy+.idd", "Energy+.schema.epJSON"]) assert(used.has(`runtime/${name.toLowerCase()}`));

  const outputs = new Map<string, Buffer>();
  for (const item of receipt.completion.outputs) outputs.set(item.path, await verify(item, "output", (name) => OUTPUT_FILE.test(name)));
  const end = outputs.get("eplusout.end"), err = outputs.get("eplusout.err");
  assert(end && err && outputs.get("eplustbl.csv")?.length && outputs.get("epluszsz.csv")?.length, "missing native completion or result artifacts");
  assertNativeCompletion(end.toString("utf8"), err.toString("utf8"));
  return receipt;
}
