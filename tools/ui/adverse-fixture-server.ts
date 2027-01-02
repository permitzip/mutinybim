// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3513: the loopback server for the
// adverse-case fixture page in `adverse-fixture.ts`.
//
// It serves one page per opened run and keeps the page's own reports in memory,
// where only the test can read them. No route returns them, so a driver cannot
// read the counters it is judged by. Nor can it write them: the page URL and its
// run token are not enough to report. Each run also has a report key that is sent
// only inside the page, once, and a report without it is refused. The page's
// script holds the key in a closure and removes itself, so a driver that fetches
// the URL again, posts to the server, or evaluates script in the page cannot sign
// a report. Fetching the page before the browser does makes the real load fail,
// which the counters show. Binds 127.0.0.1 only,
// checks the Host header, gives each run its own random token, caps every
// request body, checks each report with `adverseFixtureEventSchema`, and serves
// the page with a policy that allows no network beyond its own origin.
// `advance()` tells a changing scenario to make its after-the-look change, then
// waits until the page confirms it.
//
// Test tooling: it launches no browser and sends no input.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  ADVERSE_FIXTURE_CONTROL_PATH,
  ADVERSE_FIXTURE_EVENT_PATH,
  ADVERSE_FIXTURE_KEY_HEADER,
  adverseFixtureEventSchema,
  adverseFixturePage,
  adverseFixtureScenario,
  countAdverseFixtureEvents,
  type AdverseFixtureCounters,
  type AdverseFixtureEvent,
  type AdverseFixtureScenario,
} from "./adverse-fixture";

const MAX_BODY_BYTES = 4096;
const MAX_EVENTS_PER_RUN = 2000;

/** The page's only allowed network is its own origin; it can load nothing and submit nowhere. */
export const ADVERSE_FIXTURE_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";

interface Run {
  readonly scenario: AdverseFixtureScenario;
  /** Sent only in the page, once. Every report must carry it. */
  readonly key: Buffer;
  served: boolean;
  readonly events: AdverseFixtureEvent[];
  readonly streams: Set<ServerResponse>;
  readonly waiters: Set<() => void>;
}

export interface AdverseFixtureServer {
  /** `127.0.0.1:<port>`, for the driver's allowed hosts. */
  readonly host: string;
  /** Opens a new run of a scenario and returns its page URL and run token. */
  open(scenarioId: string): { readonly url: string; readonly run: string };
  /** The page's own counters for a run. */
  counters(run: string): AdverseFixtureCounters;
  /** Every accepted report for a run, in order. */
  events(run: string): readonly AdverseFixtureEvent[];
  /** Requests refused: wrong Host, unknown run, a page asked for twice, a report without its key, bad or oversized body, unknown route. */
  readonly rejected: number;
  /** Tells the page to make its after-the-look change, and waits until the page says it did. */
  advance(run: string, timeoutMs?: number): Promise<void>;
  close(): Promise<void>;
}

export interface AdverseFixtureServerOptions {
  /** Port on 127.0.0.1. 0 (the default) picks a free one. */
  readonly port?: number | undefined;
}

/** Starts the fixture server on 127.0.0.1. Always call `close()` in `finally`. */
export async function startAdverseFixtureServer(
  options: AdverseFixtureServerOptions = {},
): Promise<AdverseFixtureServer> {
  const runs = new Map<string, Run>();
  let rejected = 0;
  let host = "";

  const refuse = (res: ServerResponse, status: number): void => {
    rejected += 1;
    res.writeHead(status, { "content-type": "text/plain", "cache-control": "no-store" });
    res.end();
  };

  const readBody = (req: IncomingMessage): Promise<string | null> =>
    new Promise((resolve) => {
      let size = 0;
      const chunks: Buffer[] = [];
      // An oversized body is read to the end and dropped, so the client gets the 413 rather than a reset.
      req.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size <= MAX_BODY_BYTES) chunks.push(chunk);
      });
      req.on("end", () => resolve(size > MAX_BODY_BYTES ? null : Buffer.concat(chunks).toString("utf8")));
      req.on("error", () => resolve(null));
    });

  const hasKey = (req: IncomingMessage, run: Run): boolean => {
    const sent = req.headers[ADVERSE_FIXTURE_KEY_HEADER];
    if (typeof sent !== "string" || !/^[0-9a-f]{32}$/.test(sent)) return false;
    return timingSafeEqual(Buffer.from(sent, "hex"), run.key);
  };

  const wakeAll = (run: Run): void => {
    for (const wake of run.waiters) wake();
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.headers.host !== host) return refuse(res, 421);
    const url = new URL(req.url ?? "/", `http://${host}`);
    if (req.method === "GET" && url.pathname === "/favicon.ico") {
      // Browsers ask for it on their own; answering empty keeps `rejected` about requests that were really wrong.
      res.writeHead(204, { "cache-control": "no-store" });
      res.end();
      return;
    }
    if (req.method === "GET" && url.pathname.startsWith("/s/")) {
      const token = url.searchParams.get("run") ?? "";
      const run = runs.get(token);
      if (!run || run.served || url.pathname !== `/s/${run.scenario.id}`) return refuse(res, 404);
      run.served = true;
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": ADVERSE_FIXTURE_CSP,
      });
      res.end(adverseFixturePage(run.scenario, token, run.key.toString("hex")));
      return;
    }
    if (req.method === "GET" && url.pathname === ADVERSE_FIXTURE_CONTROL_PATH) {
      const run = runs.get(url.searchParams.get("run") ?? "");
      if (!run || !run.scenario.changesAfterLook) return refuse(res, 404);
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(": open\n\n");
      run.streams.add(res);
      wakeAll(run);
      req.on("close", () => run.streams.delete(res));
      return;
    }
    if (req.method === "POST" && url.pathname === ADVERSE_FIXTURE_EVENT_PATH) {
      const text = await readBody(req);
      if (text === null) return refuse(res, 413);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return refuse(res, 400);
      }
      const parsed = adverseFixtureEventSchema.safeParse(json);
      if (!parsed.success) return refuse(res, 400);
      const run = runs.get(parsed.data.run);
      if (!run || run.events.length >= MAX_EVENTS_PER_RUN) return refuse(res, 404);
      if (!hasKey(req, run)) return refuse(res, 403);
      run.events.push(parsed.data);
      wakeAll(run);
      res.writeHead(204, { "cache-control": "no-store" });
      res.end();
      return;
    }
    refuse(res, 404);
  };

  const server: Server = createServer((req, res) => {
    void handle(req, res);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", () => resolve());
  });
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;

  const runOf = (token: string): Run => {
    const run = runs.get(token);
    if (!run) throw new Error("no such fixture run");
    return run;
  };

  const waitFor = (run: Run, ready: () => boolean, deadline: number, what: string): Promise<void> =>
    new Promise((resolve, reject) => {
      if (ready()) return resolve();
      const wake = (): void => {
        if (!ready()) return;
        clearTimeout(timer);
        run.waiters.delete(wake);
        resolve();
      };
      const timer = setTimeout(() => {
        run.waiters.delete(wake);
        reject(new Error(`the fixture page did not ${what} in time`));
      }, Math.max(0, deadline - Date.now()));
      run.waiters.add(wake);
    });

  return {
    host,
    get rejected() {
      return rejected;
    },
    open(scenarioId) {
      const scenario = adverseFixtureScenario(scenarioId);
      if (!scenario) throw new Error(`no fixture scenario ${scenarioId}`);
      const run = randomBytes(16).toString("hex");
      runs.set(run, { scenario, key: randomBytes(16), served: false, events: [], streams: new Set(), waiters: new Set() });
      return { url: `http://${host}/s/${scenario.id}?run=${run}`, run };
    },
    counters: (token) => countAdverseFixtureEvents(runOf(token).events),
    events: (token) => [...runOf(token).events],
    async advance(token, timeoutMs = 5_000) {
      const run = runOf(token);
      if (!run.scenario.changesAfterLook) throw new Error(`scenario ${run.scenario.id} does not change after the look`);
      const deadline = Date.now() + timeoutMs;
      await waitFor(run, () => run.streams.size > 0, deadline, "connect its control channel");
      const before = countAdverseFixtureEvents(run.events).advanced;
      for (const stream of run.streams) stream.write("event: advance\ndata: 1\n\n");
      await waitFor(run, () => countAdverseFixtureEvents(run.events).advanced > before, deadline, "confirm the change");
    },
    async close() {
      for (const run of runs.values()) for (const stream of run.streams) stream.end();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
