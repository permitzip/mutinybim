// SPDX-License-Identifier: Apache-2.0
import { remoteWorker, type RemoteWorkerOptions } from "@permitzip/bim-mcp/render-worker";
import { settingsFrom } from "./settings";

/**
 * The entry for every platform that takes `export default { fetch }`:
 * Cloudflare Workers, Vercel, Bun and Deno among them.
 */
let settings: RemoteWorkerOptions = { secret: undefined };
/** One for as long as this memory lasts: Cloudflare may keep it, and a render in it, when a setting changes. */
const handle = remoteWorker(() => settings);

export default {
  fetch(request: Request, env?: unknown): Promise<Response> {
    // Cloudflare passes the settings. The others pass something else here, and keep them in `process.env`.
    settings = settingsFrom({ ...globalThis.process?.env, ...(isSettings(env) ? env : {}) });
    return handle(request);
  },
  // Bun reads these two: a render may be silent for longer than its default 10 s.
  idleTimeout: 0,
  maxRequestBodySize: 64 * 1024 * 1024,
};

const isSettings = (env: unknown): env is Readonly<Record<string, unknown>> => typeof env === "object" && env !== null && "MUTINYBIM_RENDER_SECRET" in env;
