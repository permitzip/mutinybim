/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { createServer } from "node:http";
import { valueOrThrow } from "@permitzip/bim-object-store/result";
import { openBucket } from "../src/s3-object-store";
import { byteRange, uploadInput } from "../src/uploads";

test("file categories come from the name and limits are exact", () => {
  for (const [name, category] of [["a.PDF", "drawing"], ["a.webm", "media"], ["a.glb", "asset"], ["a.IFC", "ifc"]]) {
    expect(uploadInput.parse({ name, size: 150 * 1024 ** 2, category: "free", user: "another" })).toEqual({ name, size: 150 * 1024 ** 2, category });
  }
  for (const [name, size] of [["a.ifc", 150 * 1024 ** 2 + 1], ["a.pdf", 0], ["a.html", 1], ["../a.png", 1], ["a.mp4", 1.5]]) {
    expect(uploadInput.safeParse({ name, size }).success).toBe(false);
  }
});

test("single byte ranges clamp end offsets and reject impossible or multipart slices", () => {
  for (const value of ["bytes=-2", "bytes=8-", "bytes=8-100"]) expect(byteRange(value, 10)).toEqual({ start: 8, end: 9, total: 10 });
  for (const value of ["bytes=10-", "bytes=-0", "bytes=5-3", "bytes=-", "bytes=1-2,5-6"]) expect(byteRange(value, 10)).toBeNull();
});

test("scoped PUTs sign exact length, media type and create-only condition, and ranges fail closed", async () => {
  let probe = false;
  const server = createServer((req, res) => {
    if (req.method === "PUT") {
      res.statusCode = probe ? 412 : 200;
      probe = true;
    }
    if (req.method === "GET") {
      res.setHeader("last-modified", new Date().toUTCString());
      res.setHeader("content-length", "2");
      if (req.headers.range === "bytes=1-2" && req.url === "/files/uploads/demo") {
        res.statusCode = 206;
        res.setHeader("content-range", "bytes 1-2/4");
      }
      res.end("bc");
      return;
    }
    res.end();
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No port");
    const store = valueOrThrow(await openBucket({ endpoint: new URL("http://127.0.0.1:" + address.port),
      bucket: "files", region: "test", accessKeyId: "test", secretAccessKey: "example", pathStyle: true, downloads: "stream" }, "uploads"));
    const target = valueOrThrow(await store.signPutUrl!("demo", 4, 60));
    const url = new URL(target.url);
    expect(url.pathname).toBe("/files/uploads/demo");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host;if-none-match");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("60");
    expect(target.headers["if-none-match"]).toBe("*");
    expect((await store.signPutUrl!("../demo", 4, 60)).ok).toBe(false);
    expect((await store.signPutUrl!("demo", 0, 60)).ok).toBe(false);
    const read = valueOrThrow(await store.getRange!("demo", { start: 1, end: 2, total: 4 }));
    expect(read?.info.key).toBe("demo");
    expect(await new Response(read?.body).text()).toBe("bc");
    expect((await store.getRange!("demo", { start: 0, end: 1, total: 4 })).ok).toBe(false);
  } finally { server.close(); }
});

test("only a named Main can be granted file access and it stays scoped to that model", async () => {
  const { cliGrant, permitsTool } = await import("../src/cli-grant");
  for (const scope of ["cli:files", "cli:files:list", "cli:files:base~branch", "cli:files:"]) expect(cliGrant(scope)).toBeNull();
  const grant = cliGrant("cli:files:base");
  expect(grant).toEqual({ kind: "files", target: "base" });
  if (!grant) throw new Error("Expected one model");
  const script = { source: "checked" };
  expect(permitsTool(grant, "bim_run_script", { model_id: "base", script })).toBe(true);
  expect(permitsTool(grant, "bim_run_script", { model_id: "other", script })).toBe(false);
  expect(permitsTool(grant, "bim_run_script", { model_id: "base", branch: "copy", script })).toBe(false);
});
