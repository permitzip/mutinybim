// SPDX-License-Identifier: Apache-2.0
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ScriptFileExporter } from "../host";
import { exportScriptRequests } from "../scripts/export-files";

/**
 * Local MCP host exporter: writes exported 3D/BIM files under `outDir/<modelId>/`
 * and returns the absolute file path in `bim_run_script`'s `exported_files` field.
 */
export function localScriptFileExporter(outDir: string = path.join(/*turbopackIgnore: true*/ tmpdir(), "mutinybim-exports")): ScriptFileExporter {
  const root = path.resolve(/*turbopackIgnore: true*/ outDir);
  return async (_extra, args, model, requests) => {
    const safeModel = (args.model_id || model.modelId || "model").replace(/[^A-Za-z0-9._-]/g, "_");
    const dir = path.join(/*turbopackIgnore: true*/ root, safeModel);
    await mkdir(/*turbopackIgnore: true*/ dir, { recursive: true });
    return exportScriptRequests(model, requests, {
      project: { id: args.project_id || safeModel, name: args.model_id || model.modelId || "Building Model" },
      async persist(artifact) {
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const filePath = path.join(/*turbopackIgnore: true*/ dir, `${stamp}-${artifact.fileName}`);
        await writeFile(/*turbopackIgnore: true*/ filePath, artifact.bytes);
        return { filePath };
      },
    });
  };
}
