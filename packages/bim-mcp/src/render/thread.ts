// SPDX-License-Identifier: Apache-2.0
import { Worker, type ResourceLimits, type TransferListItem } from "node:worker_threads";

/**
 * Resolve the loader and the worker in Node, inside the new thread. A server
 * bundler can replace a parent's require.resolve with a numeric module ID and
 * move a standalone worker URL away from its sibling imports. Only our own
 * module URL enters this bootstrap. Job inputs travel separately as workerData.
 */
const boot = `
  (async () => {
    const source = new URL(${JSON.stringify(import.meta.url)});
    const local = require("node:module").createRequire(source);
    let loader;
    try {
      loader = local.resolve("tsx/esm/api");
    } catch {
      throw new Error("This host can't start the render job: it runs from TypeScript source without tsx installed.");
    }
    local(loader).register();
    await import(new URL("./worker.ts", source).href);
  })().catch((err) => {
    require("node:worker_threads").parentPort.postMessage({ ok: false, message: "The render job couldn't start: " + (err && err.message ? err.message : String(err)) });
  });
`;

export function startRenderThread(workerData: unknown, options: { readonly transferList?: readonly TransferListItem[]; readonly resourceLimits?: ResourceLimits } = {}): Worker {
  return new Worker(boot, {
    eval: true,
    workerData,
    execArgv: [],
    ...(options.transferList ? { transferList: [...options.transferList] } : {}),
    ...(options.resourceLimits ? { resourceLimits: options.resourceLimits } : {}),
  });
}
