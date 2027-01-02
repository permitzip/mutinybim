// SPDX-License-Identifier: Apache-2.0
import type { RemoteWorkerOptions } from "@permitzip/bim-mcp/render-worker";

/** The commit `build.mjs` built from. */
declare const MUTINYBIM_BUILT_FROM: string | undefined;

/**
 * The worker's settings, the same on every platform:
 *
 *   MUTINYBIM_RENDER_SECRET           the secret it shares with the MutinyBIM server (required; at least 32 characters)
 *   MUTINYBIM_RENDER_SECRET_PREVIOUS  the secret before it, while one is replaced by the next (optional)
 *   MUTINYBIM_RENDER_MEMORY_MB        the most memory a scene may take; a larger one is refused in words (optional)
 *   MUTINYBIM_BUILD                   this build's commit; a server that names another is refused (default: the commit it was built from)
 */
export function settingsFrom(env: Readonly<Record<string, unknown>>): RemoteWorkerOptions {
  const setting = (name: string) => {
    const value = env[name];
    return typeof value === "string" || typeof value === "number" ? String(value).trim() || undefined : undefined;
  };
  const memory = setting("MUTINYBIM_RENDER_MEMORY_MB");
  const megabytes = memory === undefined ? undefined : Number(memory);
  if (megabytes !== undefined && !(megabytes > 0 && Number.isFinite(megabytes * 1024 * 1024))) throw new Error(`MUTINYBIM_RENDER_MEMORY_MB is a number of megabytes, not "${memory}".`);
  const previousSecret = setting("MUTINYBIM_RENDER_SECRET_PREVIOUS");
  const build = setting("MUTINYBIM_BUILD") ?? (typeof MUTINYBIM_BUILT_FROM === "string" ? MUTINYBIM_BUILT_FROM : undefined);
  return {
    secret: setting("MUTINYBIM_RENDER_SECRET"),
    ...(previousSecret ? { previousSecret } : {}),
    ...(build ? { build } : {}),
    ...(megabytes !== undefined ? { maxSceneBytes: megabytes * 1024 * 1024 } : {}),
  };
}
