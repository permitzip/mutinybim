/** @jest-environment node */
import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import { parseReviewContext, ReviewAccessDenied } from "../src/model-reviews";
import { configuredReviews } from "../src/review-provider";

const origin = "http://127.0.0.1:3100";
const target = { userId: "member", modelId: "example", branch: "draft", revision: 4 };
const sessionId = "b2cb54a2-06d1-4a07-9faf-d3abca5f37c9";
const key = "test-only".repeat(4);

async function provider(handler: RequestListener) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected HTTP server");
  const read = configuredReviews(origin, {
    MUTINYBIM_WEB_REVIEWS_URL: "http://127.0.0.1:" + address.port + "/shared", MUTINYBIM_WEB_REVIEWS_KEY: key,
  })!;
  try { return await read({ ...target, sessionId }); }
  finally { server.close(); server.closeAllConnections(); }
}

test("reviews are off unless both settings are explicitly configured", () => {
  expect(configuredReviews(origin, {})).toBeUndefined();
  expect(() => configuredReviews(origin, { MUTINYBIM_WEB_REVIEWS_KEY: key })).toThrow();
  for (const url of ["http://127.0.0.1:8181", "https://example.org/?x=3", "https://name@example.org", "http://example.org"]) {
    expect(() => configuredReviews("https://app.example", { MUTINYBIM_WEB_REVIEWS_URL: url, MUTINYBIM_WEB_REVIEWS_KEY: key })).toThrow();
  }
});

test("only the admitted target is sent, and only display fields come back", async () => {
  const item = { title: "Clearance", firm: "River Workshop", summary: "Allow extra space above the ceiling.", revision: 4 };
  let request;
  const rows = await provider(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    request = [req.method, req.url, req.headers.authorization, req.headers.cookie, req.headers["x-review-session-id"], JSON.parse(body)];
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ reviews: [{ ...item, notes: "not for display" }] }));
  });
  expect(request).toEqual(["POST", "/shared", "Bearer " + key, undefined, sessionId, target]);
  expect(rows).toEqual([item]);
});

test("access refusals are distinct from provider outages and never return service details", async () => {
  for (const status of [403, 404]) {
    await expect(provider((_req, res) => res.writeHead(status).end("details"))).rejects.toBeInstanceOf(ReviewAccessDenied);
  }
  await expect(provider((_req, res) => res.writeHead(503).end("details"))).rejects.toThrow("Reviews unavailable");
});

test("a redirect, a large response and malformed rows fail closed", async () => {
  let calls = 0;
  await expect(provider((_req, res) => {
    calls++;
    res.writeHead(307, { Location: "/other" }).end();
  })).rejects.toThrow();
  expect(calls).toBe(1);
  for (const data of [{ reviews: [{}] }, { reviews: [], other: "x".repeat(524288) }]) {
    await expect(provider((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(data));
    })).rejects.toThrow();
  }
});

test("hosted reviews offer only distinct, readable firm choices", () => {
  const first = { name: "East Office", key: "one" };
  const valid = { choices: [first], selected: "one", version: "active" };
  expect(parseReviewContext({ ...valid, extra: true, choices: [{ ...first, extra: true }] })).toEqual(valid);
  for (const bad of [
    { ...valid, selected: "missing" },
    { ...valid, choices: [first, { key: "two", name: "EAST  office" }] },
    { ...valid, choices: [first, { key: "one", name: "Another office" }] },
    { ...valid, choices: [{ ...first, name: sessionId }] },
  ]) expect(() => parseReviewContext(bad)).toThrow();
});

test("hosted reviews opt in to firm selection and pass the resulting version to the reader", async () => {
  const requests: unknown[] = [];
  const choice = { key: "one", version: "first" };
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    requests.push([req.url, req.headers["x-review-session-id"], req.headers["x-review-context-version"], JSON.parse(body)]);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(req.url === "/shared/context"
      ? { choices: [{ name: "East Office", key: "one" }], selected: "one", version: "second" }
      : { reviews: [] }));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected HTTP server");
    const env = { MUTINYBIM_WEB_REVIEWS_URL: "http://127.0.0.1:" + address.port + "/shared", MUTINYBIM_WEB_REVIEWS_KEY: key };
    expect(configuredReviews(origin, env)?.context).toBeUndefined();
    const reader = configuredReviews(origin, { ...env, MUTINYBIM_WEB_REVIEW_CONTEXT: "1" })!;
    const subject = { ...target, sessionId };
    const context = await reader.context!(subject, choice);
    await reader(subject, context.version);
    expect(requests).toEqual([
      ["/shared/context", sessionId, undefined, { ...target, selection: choice }],
      ["/shared", sessionId, "second", target],
    ]);
  } finally { server.close(); server.closeAllConnections(); }
});
