// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { asElementId, computeAnalysisInputFingerprint } from "@permitzip/bim-kernel";
import { roomMesh } from "../../packages/bim-pack-mechanical/src/airflow/room-mesh.ts";

const engine = "OpenFOAM";
const engineVersion = "14";

/** Prepare a read-only review receipt. Rebuild the mesh from native geometry at dispatch. */
export function prepareBox(model, spec) {
  const { spaceId, maxCellM, maxCells, speedMps, iterations } = spec;
  const { mesh, refused } = roomMesh(model, { spaceId, maxCellM, maxCells });
  if (!mesh) throw Error(refused);
  if (!Number.isFinite(speedMps) || speedMps <= 0 || speedMps > 5 || !Number.isInteger(iterations) ||
      iterations < 1 || iterations > 500 || maxCells > 50000) throw Error("Check the benchmark speed and worker limits.");
  const { originM, dimensionsM, counts } = mesh;
  const input = { spaceId, maxCellM, maxCells, speedMps, iterations, originM, dimensionsM };
  const watchedElementIds = [asElementId(spaceId)];
  const inputFingerprint = computeAnalysisInputFingerprint(model, watchedElementIds, {
    engine, engineVersion, modelId: model.modelId, revision: model.revision, input,
  });
  return { inputFingerprint, input, counts, watchedElementIds, modelRevision: model.revision, engine, engineVersion };
}

/** A single-flight in-memory queue per isolated host. Approval comes from the host, never the script.
 * Model revision is a conservative dependency including newly added walls and openings. */
export function createBoxQueue(solve, prepare = prepareBox) {
  let tail = Promise.resolve();
  let pending = 0;
  return function submit(currentModel, request, approvedFingerprint) {
    const spec = structuredClone(request);
    const { input, counts, ...base } = prepare(currentModel(),spec);
    if (!approvedFingerprint || base.inputFingerprint !== approvedFingerprint) throw Error("Review the current case before dispatch.");
    if (pending >= 8) throw Error("Wait for an active case to finish.");
    pending++;
    const controller = new AbortController();
    const createdAt = new Date().toISOString();
    let record = { ...base, id: randomUUID(), createdAt, status: "queued", warnings: [], diagnostics: [] };
    function current() {
      try { return prepare(currentModel(),spec).inputFingerprint === approvedFingerprint; }
      catch { return false; }
    }
    const read = () => {
      if (record.status !== "failed" && !current()) {
        const { metrics, ...meta } = record;
        record = { ...meta, status: "stale" };
        controller.abort();
      }
      return structuredClone(record);
    };
    const done = tail.then(async () => {
      const started = Date.now();
      try {
        if (read().status === "stale") return;
        controller.signal.throwIfAborted();
        record.status = "running";
        const result = await solve(input,controller.signal);
        controller.signal.throwIfAborted();
        if (result.spaceId !== input.spaceId || JSON.stringify(result.counts) !== JSON.stringify(counts) ||
            result.vectors.length !== counts.reduce((a,b) => a*b,1) ||
            result.vectors.some(v => v.length !== 3 || !v.every(Number.isFinite))) throw Error("Solver output mismatched the approved room.");
        record = { ...record, status: "succeeded", metrics: result, warnings: [result.warning] };
      } catch (err) {
        if (record.status !== "stale") record = { ...record, status: "failed", error: controller.signal.aborted ? "Cancelled" : String(err) };
      } finally {
        pending--;
        record.completedAt = new Date().toISOString();
        record.durationMs = Date.now() - started;
      }
    }).then(read);
    tail = done.then(() => undefined, () => undefined);
    return { read, done, cancel: () => controller.abort() };
  };
}
