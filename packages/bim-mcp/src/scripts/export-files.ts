import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { asElementId, type ModelState } from "@permitzip/bim-kernel";
import {
  exportTo,
  type ExportedArtifact,
  type ExportScope,
} from "@permitzip/bim-kernel/formats";
import type { ScriptExportRequest } from "@permitzip/bim-script";
import type { ScriptExportedFile, ScriptFileExporter } from "../host";

export interface ExportArtifactToPersist {
  readonly request: ScriptExportRequest;
  readonly artifact: ExportedArtifact;
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly mime: string;
  readonly sha256: string;
  readonly revision: number;
}

export interface PersistedExportLocation {
  readonly downloadUrl?: string;
  readonly filePath?: string;
}

export interface ExportScriptRequestsOptions {
  /** Called for each exported file so the host can save it and return a download URL or file path. */
  readonly persist?: (artifact: ExportArtifactToPersist) => Promise<PersistedExportLocation | void>;
  /** Project metadata passed to `EXPORT_TARGET_POINT` writers. */
  readonly project?: { readonly id: string; readonly name: string; readonly number?: string };
  /** ISO 8601 timestamp passed to deterministic export writers (defaults to current time). */
  readonly timeStamp?: string;
}

const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "model/gltf-binary": ".glb",
  "model/obj": ".obj",
  "model/stl": ".stl",
  "application/x-step": ".ifc",
  "model/ifc": ".ifc",
};

function sanitizeFileName(raw: string, fallbackStem: string, mime: string): string {
  const ext = MIME_EXTENSIONS[mime] ?? "";
  const cleaned = raw
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._ -]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/^[.-]+/, "")
    .slice(0, 100);
  const base = cleaned || fallbackStem;
  if (ext && !base.toLowerCase().endsWith(ext)) return `${base}${ext}`;
  return base;
}

function defaultFileStem(model: ModelState, req: ScriptExportRequest): string {
  const modelPart = (model.modelId || "model").replace(/[^A-Za-z0-9._-]/g, "-");
  if (req.scope.kind === "elements") {
    if (req.scope.ids.length === 1) {
      const id = req.scope.ids[0]!;
      const el = model.elements[id];
      if (el && el.kind === "part" && el.mark.trim()) return el.mark.trim();
      if (el && el.kind === "part_type" && el.definition.typeName.trim()) return el.definition.typeName.trim();
      return id;
    }
    return `${modelPart}-${req.scope.ids.length}-elements`;
  }
  if (req.scope.kind === "level") {
    const lv = model.elements[req.scope.levelId];
    const name = lv && lv.kind === "level" ? lv.name : req.scope.levelId;
    return `${modelPart}-${name}`;
  }
  return modelPart;
}

function toKernelScope(scope: ScriptExportRequest["scope"]): ExportScope {
  if (scope.kind === "model") return { kind: "model" };
  if (scope.kind === "level") return { kind: "level", levelId: asElementId(scope.levelId) };
  return { kind: "elements", ids: scope.ids.map((id) => asElementId(id)) };
}

async function ensureTargetLoaded(target: string): Promise<void> {
  if (target === "ifc" || target.endsWith(".ifc")) {
    try {
      // Optional built-in IFC target registration when @permitzip/bim-ifc is installed.
      const modName = "@permitzip/bim-ifc";
      await import(modName);
    } catch {
      // Non-fatal: exportTo will report a clear unknown-target error if IFC is unavailable.
    }
  }
}

/**
 * Default host-side exporter for `bim_run_script` (`ctx.export` / `documents.exportModel`).
 * Runs each queued export through `EXPORT_TARGET_POINT` (`glb`, `obj`, `stl`, `ifc`,
 * or any registered add-on export target), hashes the output, and invokes `opts.persist`
 * when supplied so the host can return a download link or local file path.
 */
export async function exportScriptRequests(
  model: ModelState,
  requests: readonly ScriptExportRequest[],
  opts: ExportScriptRequestsOptions = {},
): Promise<readonly ScriptExportedFile[]> {
  if (requests.length === 0) return [];
  const timeStamp = opts.timeStamp ?? new Date().toISOString();
  const project = opts.project ?? { id: model.modelId || "model", name: model.modelId || "Building Model" };
  const out: ScriptExportedFile[] = [];
  for (const req of requests) {
    await ensureTargetLoaded(req.target);
    const artifact = exportTo(req.target, {
      model,
      project,
      timeStamp,
      scope: toKernelScope(req.scope),
      ...(req.fileName !== undefined ? { fileName: req.fileName } : {}),
      options: {
        ...(req.detail !== undefined ? { detail: req.detail } : {}),
        ...(req.centerAtOrigin !== undefined ? { centerAtOrigin: req.centerAtOrigin } : {}),
        ...(req.unit !== undefined ? { unit: req.unit } : {}),
        ...(req.upAxis !== undefined ? { upAxis: req.upAxis } : {}),
      },
    });
    const bytes = artifact.bytes;
    const mime = artifact.row.mediaType;
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const fallbackStem = defaultFileStem(model, req);
    const fileName = sanitizeFileName(req.fileName ?? artifact.row.fileName ?? fallbackStem, fallbackStem, mime);
    const persisted = opts.persist
      ? await opts.persist({
          request: req,
          artifact,
          bytes,
          fileName,
          mime,
          sha256,
          revision: model.revision,
        })
      : undefined;
    const downloadUrl = persisted && typeof persisted === "object" ? persisted.downloadUrl : undefined;
    const filePath = persisted && typeof persisted === "object" ? persisted.filePath : undefined;
    out.push({
      label: req.label,
      target: req.target,
      fileName,
      mime,
      sizeBytes: bytes.byteLength,
      sha256,
      revision: model.revision,
      scope: req.scope,
      ...(downloadUrl ? { downloadUrl } : {}),
      ...(filePath ? { filePath } : {}),
      metadata: {
        summary: artifact.row.summary,
        counts: artifact.row.counts,
        ...(artifact.row.warnings.length > 0 ? { warnings: artifact.row.warnings } : {}),
      },
    });
  }
  return out;
}

/**
 * Local MCP host exporter: writes exported 3D/BIM files under `outDir/<modelId>/`
 * and returns the absolute file path in `bim_run_script`'s `exported_files` field.
 */
export function localScriptFileExporter(outDir: string = path.join(tmpdir(), "mutinybim-exports")): ScriptFileExporter {
  const root = path.resolve(outDir);
  return async (_extra, args, model, requests) => {
    const safeModel = (args.model_id || model.modelId || "model").replace(/[^A-Za-z0-9._-]/g, "_");
    const dir = path.join(root, safeModel);
    await mkdir(dir, { recursive: true });
    return exportScriptRequests(model, requests, {
      project: { id: args.project_id || safeModel, name: args.model_id || model.modelId || "Building Model" },
      async persist(artifact) {
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const filePath = path.join(dir, `${stamp}-${artifact.fileName}`);
        await writeFile(filePath, artifact.bytes);
        return { filePath };
      },
    });
  };
}
