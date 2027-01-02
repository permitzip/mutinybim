// SPDX-License-Identifier: Apache-2.0
// Makes dist/, or the folder named: for each platform a folder to deploy as it is, with its own file from deploy/ and one bundle.
// The fetch bundle imports nothing. The container's imports only Node's own modules.
import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Each bundle is deployed by itself, so it carries the license of the one package it holds a copy of.
const licenses = `/*!
MutinyBIM render worker, Apache-2.0: https://github.com/permitzip/mutinybim/blob/main/LICENSE

It contains zod:

${readFileSync(fileURLToPath(new URL("LICENSE", import.meta.resolve("zod/package.json"))), "utf8").trim()}
*/`;
const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const out = resolve(process.argv[2] ?? here("dist"));
const shared = { absWorkingDir: here("."), bundle: true, format: "esm", target: "es2022", minifySyntax: true, outdir: out, define: { MUTINYBIM_BUILT_FROM: JSON.stringify(builtFrom()) ?? "undefined" }, outExtension: { ".js": ".mjs" }, logLevel: "warning", legalComments: "inline", footer: { js: licenses } };

// Only its own folder is emptied: another may hold anything.
if (!process.argv[2]) rmSync(out, { recursive: true, force: true });
cpSync(here("deploy"), out, { recursive: true });
await Promise.all([
  build({
    ...shared, platform: "neutral", mainFields: ["module", "main"],
    // Vercel finds an entry by where it is.
    entryPoints: { worker: "src/worker.ts", "cloudflare/worker": "src/worker.ts", "vercel/api/render": "src/worker.ts" },
  }),
  build({ ...shared, platform: "node", entryPoints: { "container/server": "src/server.ts" } }),
]);

/** The commit, which a web app that names another refuses. None outside a checkout. */
function builtFrom() {
  const given = process.env.MUTINYBIM_BUILD?.trim();
  if (given) return given;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: here("."), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
}
