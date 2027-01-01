// SPDX-License-Identifier: Apache-2.0
import cluster from "node:cluster";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { availableParallelism, totalmem } from "node:os";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { remoteWorker } from "@permitzip/bim-mcp/render-worker";
import { settingsFrom } from "./settings";

/**
 * The entry for a plain Node process: any container host, AWS Lambda Web
 * Functions or a computer of your own. A worker renders on one thread, so
 * this starts one process per processor and they share the port.
 */

/** Node's HTTP server in front of a fetch handler. */
export function serve(handle: (request: Request) => Promise<Response>): Server {
  const server = createServer((req, res) => {
    void (async () => {
      const answer = await handle(requestOf(req));
      if (!answer.body) return void res.writeHead(answer.status, Object.fromEntries(answer.headers)).end();
      // Either way the trace ends when the other side hangs up. `pipeline` doesn't see to it when that was before it began.
      if (res.destroyed) return void (await answer.body.cancel());
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      await pipeline(Readable.fromWeb(answer.body as ReadableStream), res);
    })().catch(() => res.destroy());
  });
  // A connection with nothing crossing it for this long has lost its other end.
  server.timeout = 120_000;
  return server;
}

function requestOf(req: IncomingMessage): Request {
  const method = req.method ?? "GET";
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, String(value));
  const init = { method, headers, ...(method === "GET" || method === "HEAD" ? {} : { body: Readable.toWeb(req), duplex: "half" }) };
  return new Request(new URL(req.url ?? "/", "http://render-worker"), init as RequestInit);
}

/** What Node, the packed scene and the rows on their way out take beside the scene. */
const OWN_MEGABYTES = 120;

/** What one of `processes` can give a scene: of the container's limit, or the computer's memory where there is none. */
function sceneMegabytes(processes: number): number {
  const limit = process.constrainedMemory();
  const bytes = limit > 0 ? Math.min(limit, totalmem()) : totalmem();
  return Math.max(1, Math.floor(bytes / processes / 1024 / 1024) - OWN_MEGABYTES);
}

/**
 * Start from the environment: `settings.ts`, and
 *
 *   PORT, HOST                     where to listen (default 8080 on every address)
 *   MUTINYBIM_RENDER_PROCESSES     renders' parts traced at once (default: one per processor)
 *   MUTINYBIM_RENDER_MEMORY_MB     the most memory a scene may take (default: each process's share, less what Node itself needs)
 */
export function start(env: NodeJS.ProcessEnv): void {
  // Lambda Web Functions say where to listen with one setting.
  const lambda = env.AWS_LAMBDA_HTTP_ENDPOINT?.trim();
  const [, lambdaHost, lambdaPort] = (lambda && /^([\w.-]+):(\d{1,5})$/.exec(lambda)) || [];
  if (lambda && !Number(lambdaPort)) throw new Error(`AWS_LAMBDA_HTTP_ENDPOINT="${lambda}" is not host:port.`);
  const port = Number(lambdaPort ?? (env.PORT?.trim() || 8080));
  // Left out, Node listens on IPv6 and IPv4. Some private networks, such as Fly's, have only IPv6.
  const host = lambdaHost ?? (env.HOST?.trim() || undefined);
  const where = host === undefined ? `port ${port} on every address` : `${host}:${port}`;
  const processes = env.MUTINYBIM_RENDER_PROCESSES?.trim() ? Number(env.MUTINYBIM_RENDER_PROCESSES) : availableParallelism();
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error(`${lambda ? `AWS_LAMBDA_HTTP_ENDPOINT="${lambda}"` : `PORT="${env.PORT}"`} is not a port.`);
  if (!Number.isInteger(processes) || processes < 1) throw new Error(`MUTINYBIM_RENDER_PROCESSES="${env.MUTINYBIM_RENDER_PROCESSES}" is not a whole number of at least 1.`);
  const before = env.MUTINYBIM_RENDER_SECRET_PREVIOUS?.trim();
  if (before && before.length < 32) throw new Error("MUTINYBIM_RENDER_SECRET_PREVIOUS is shorter than 32 characters.");
  if ((env.MUTINYBIM_RENDER_SECRET?.trim().length ?? 0) < 32) throw new Error("MUTINYBIM_RENDER_SECRET isn't set, or is shorter than 32 characters (openssl rand -hex 32).");

  const quit = () => process.exit(0);
  process.on("SIGTERM", quit);
  process.on("SIGINT", quit);
  if (!cluster.isPrimary || processes === 1) {
    serve(remoteWorker(settingsFrom({ ...env, MUTINYBIM_RENDER_MEMORY_MB: env.MUTINYBIM_RENDER_MEMORY_MB?.trim() || sceneMegabytes(processes) }))).listen(port, host, () => {
      if (cluster.isPrimary) console.log(`[render-worker] on ${where}`);
    });
    return;
  }
  let listening = false;
  cluster.once("listening", () => {
    listening = true;
    console.log(`[render-worker] ${processes} processes on ${where}`);
  });
  cluster.on("exit", (_worker, code, signal) => {
    // One that never got to listen (the port is taken) would only fail again.
    if (!listening) process.exit(1);
    console.error(`[render-worker] a process ended (${signal ?? code}); starting another`);
    setTimeout(() => cluster.fork(), 1_000);
  });
  for (let i = 0; i < processes; i += 1) cluster.fork();
}
