/**
 * SPDX-License-Identifier: Apache-2.0
 *
 * Heavy tier, step 1: compile the Station 9 public export to an EnergyPlus epJSON with MutinyBIM's thermal
 * compiler, validate it, and write a summary the checker reads. No EnergyPlus needed; safe on any machine.
 *
 *   node node_modules/tsx/dist/cli.mjs benchmarks/station-9/heavy/energyplus/compile.mts <out-dir> [model.json(.gz)]
 *
 * Writes <out-dir>/station9.epJSON and <out-dir>/compile-summary.json.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import type { ModelState } from "@permitzip/bim-kernel";
import { compileModelToEpJson, validateEpJsonDocument } from "@permitzip/bim-pack-thermal";

const HERE = dirname(fileURLToPath(import.meta.url));
const outDir = process.argv[2];
if (!outDir) {
  console.error("usage: compile.mts <out-dir> [model.json(.gz)]");
  process.exit(3);
}
const modelPath = process.argv[3] ?? join(HERE, "..", "..", "model", "station9-c44-public.json.gz");
const raw = readFileSync(modelPath);
const model = JSON.parse((modelPath.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8")) as ModelState;
const answers = JSON.parse(readFileSync(join(HERE, "..", "..", "answers.json"), "utf8"));

const t0 = performance.now();
const c = compileModelToEpJson(model) as any;
const ms = Math.round(performance.now() - t0);
const ep = c.epJson as Record<string, Record<string, any>>;
const v = validateEpJsonDocument(ep) as any;
const count = (k: string) => Object.keys(ep[k] ?? {}).length;
const fen = Object.entries(ep["FenestrationSurface:Detailed"] ?? {});
const doorsFen = fen.filter(([, f]) => /door/i.test(String(f.surface_type)));

// The five bay doors, found by element id in the fenestration names.
const els = Object.values(model.elements) as any[];
const bayDoors = (answers.answers["bay.doors"].value as any[]).map((d) => {
  const el = els.find((e) => e.kind === "opening" && e.mark === d.mark);
  const hits = el ? fen.filter(([name]) => name.toLowerCase().includes(String(el.id).toLowerCase())).map(([n]) => n) : [];
  return { mark: d.mark, elementId: el?.id ?? null, inEpJson: hits.length > 0, surfaces: hits };
});
const bayNumber = answers.answers["bay.space"].value.number;
const zones = Object.keys(ep.Zone ?? {});
const bayZone = zones.find((z) => new RegExp(`(^|[^0-9])${bayNumber}$`).test(z)) ?? null;

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "station9.epJSON"), c.jsonText);
const summary = {
  modelSha256: createHash("sha256").update(raw).digest("hex"),
  epJsonSha256: createHash("sha256").update(c.jsonText).digest("hex"),
  compileMs: ms,
  zones: count("Zone"),
  surfaces: count("BuildingSurface:Detailed"),
  fenestration: fen.length,
  doors: doorsFen.length,
  designDays: count("SizingPeriod:DesignDay"),
  bayZone,
  bayDoors,
  bayDoorsInEpJson: bayDoors.filter((d) => d.inEpJson).length,
  validateOk: v.ok,
  validateErrors: (v.errors ?? []).slice(0, 20),
  compilerWarnings: (c.warnings ?? []).length,
  compilerWarningSample: (c.warnings ?? []).slice(0, 10),
};
writeFileSync(join(outDir, "compile-summary.json"), JSON.stringify(summary, null, 2));
console.log(`compiled in ${ms} ms: ${summary.zones} zones, ${summary.surfaces} surfaces, ${summary.fenestration} fenestration (${summary.doors} doors), bay doors ${summary.bayDoorsInEpJson}/5, validator ${v.ok ? "ok" : "FAILED"}, ${summary.compilerWarnings} compiler warnings; bay zone ${bayZone}`);
process.exit(v.ok ? 0 : 1);
