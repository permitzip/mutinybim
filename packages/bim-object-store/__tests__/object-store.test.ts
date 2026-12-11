/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isObjectKey, memoryObjectStore, readAll, scopedObjectStore, streamOf, type ObjectStore } from "../src/index";
import { diskObjectStore } from "../src/disk";

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array | null) => (data ? new TextDecoder().decode(data) : null);

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "object-store-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("object keys", () => {
  it.each(["a", "a/b.pdf", ".model-files-backfilled-v1", "alex/sets/projects/p/building-model/x.json"])("accepts %p", (key) => {
    expect(isObjectKey(key)).toBe(true);
  });
  it.each(["", "/a", "a/", "a//b", "../a", "a/../b", "a/./b", ".", "..", "a\\b", "a\u0000b", "a\nb", "x".repeat(1025)])("refuses %p", (key) => {
    expect(isObjectKey(key)).toBe(false);
  });
});

describe.each<[string, () => ObjectStore]>([
  ["memory", () => memoryObjectStore()],
  ["disk", () => diskObjectStore(path.join(dir, "store"))],
])("%s store", (_name, make) => {
  it("stores, reads and describes an object", async () => {
    const store = make();
    expect(await store.put("a/b/c.txt", bytes("hello"), { contentType: "text/plain" })).toEqual({ existed: false });
    expect(text(await store.getBytes("a/b/c.txt"))).toBe("hello");
    const head = await store.head("a/b/c.txt");
    expect(head).toEqual({ key: "a/b/c.txt", sizeBytes: 5, modifiedAt: expect.any(String) });
    expect(Number.isNaN(Date.parse(head?.modifiedAt ?? ""))).toBe(false);
    const got = await store.get("a/b/c.txt");
    expect(got?.info).toEqual(head);
    expect(text(got ? await readAll(got.body) : null)).toBe("hello");
  });

  it("answers null for what isn't stored, including folders", async () => {
    const store = make();
    await store.put("a/b.txt", bytes("x"));
    for (const key of ["nothing", "a", "a/b.txt/c"]) {
      expect(await store.head(key)).toBeNull();
      expect(await store.get(key)).toBeNull();
      expect(await store.getBytes(key)).toBeNull();
    }
  });

  it("stores a stream", async () => {
    const store = make();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes("one "));
        c.enqueue(bytes("two"));
        c.close();
      },
    });
    await store.put("streamed.bin", body);
    expect(text(await store.getBytes("streamed.bin"))).toBe("one two");
  });

  it("writes once with ifAbsent and overwrites without it", async () => {
    const store = make();
    expect(await store.put("k", bytes("first"), { ifAbsent: true })).toEqual({ existed: false });
    expect(await store.put("k", bytes("second"), { ifAbsent: true })).toEqual({ existed: true });
    expect(await store.put("k", streamOf(bytes("third")), { ifAbsent: true })).toEqual({ existed: true });
    expect(text(await store.getBytes("k"))).toBe("first");
    expect(await store.put("k", bytes("fourth"))).toEqual({ existed: false });
    expect(text(await store.getBytes("k"))).toBe("fourth");
  });

  it("lets one of two racing write-once puts win", async () => {
    const store = make();
    const results = await Promise.all([store.put("race", bytes("a"), { ifAbsent: true }), store.put("race", bytes("b"), { ifAbsent: true })]);
    expect(results.filter((r) => !r.existed)).toHaveLength(1);
    expect(["a", "b"]).toContain(text(await store.getBytes("race")));
  });

  it("lists what is directly under a folder, in name order", async () => {
    const store = make();
    await store.put("top.txt", bytes("1"));
    await store.put("f/b.txt", bytes("22"));
    await store.put("f/a.txt", bytes("333"));
    await store.put("f/sub/deep.txt", bytes("4"));
    await store.put("f/sub2/x/y.txt", bytes("5"));
    const listed = await store.list("f");
    expect(listed.objects.map((o) => [o.name, o.key, o.sizeBytes])).toEqual([["a.txt", "f/a.txt", 3], ["b.txt", "f/b.txt", 2]]);
    expect(listed.folders).toEqual(["sub", "sub2"]);
    const top = await store.list("");
    expect(top.objects.map((o) => o.key)).toEqual(["top.txt"]);
    expect(top.folders).toEqual(["f"]);
    expect(await store.list("missing")).toEqual({ objects: [], folders: [] });
    expect(await store.list("top.txt")).toEqual({ objects: [], folders: [] });
  });

  it("deletes an object and a folder, and ignores what isn't there", async () => {
    const store = make();
    await store.put("f/a.txt", bytes("1"));
    await store.put("f/sub/b.txt", bytes("2"));
    await store.put("g/c.txt", bytes("3"));
    await store.put("fg/d.txt", bytes("4"));
    await store.delete("f/a.txt");
    await store.delete("f/a.txt");
    expect(await store.head("f/a.txt")).toBeNull();
    await store.deletePrefix("f");
    await store.deletePrefix("f");
    expect(await store.head("f/sub/b.txt")).toBeNull();
    expect(text(await store.getBytes("g/c.txt"))).toBe("3");
    expect(text(await store.getBytes("fg/d.txt"))).toBe("4");
  });

  it("refuses keys that would leave the store, before touching anything", async () => {
    const store = make();
    for (const key of ["../escape", "/abs", "a/../../b", "a\\b"]) {
      await expect(store.put(key, bytes("x"))).rejects.toThrow(/can't be a stored file's name/);
      await expect(store.head(key)).rejects.toThrow(/can't be a stored file's name/);
      await expect(store.getBytes(key)).rejects.toThrow(/can't be a stored file's name/);
      await expect(store.delete(key)).rejects.toThrow(/can't be a stored file's name/);
      await expect(store.list(key)).rejects.toThrow(/can't be a stored file's name/);
      await expect(store.deletePrefix(key)).rejects.toThrow(/can't be a stored file's name/);
    }
    await expect(store.deletePrefix("")).rejects.toThrow(/can't be a stored file's name/);
  });
});

describe("scoped store", () => {
  it("keeps keys relative to its folder and can't reach outside it", async () => {
    const whole = memoryObjectStore();
    await whole.put("other/secret.txt", bytes("no"));
    const alex = scopedObjectStore(whole, "alex/sets");
    await alex.put("a/b.pdf", bytes("pdf"));
    expect(text(await whole.getBytes("alex/sets/a/b.pdf"))).toBe("pdf");
    expect(await alex.head("a/b.pdf")).toEqual(expect.objectContaining({ key: "a/b.pdf", sizeBytes: 3 }));
    expect((await alex.list("a")).objects.map((o) => [o.key, o.name])).toEqual([["a/b.pdf", "b.pdf"]]);
    expect((await alex.list("")).folders).toEqual(["a"]);
    await expect(alex.getBytes("../../other/secret.txt")).rejects.toThrow(/can't be a stored file's name/);
    await alex.deletePrefix("a");
    expect(whole.size).toBe(1);
    expect(alex.signReadUrl).toBeUndefined();
  });
});

describe("disk store", () => {
  it("keeps files at their key's path, and never lists or accepts its write folder", async () => {
    const root = path.join(dir, "store");
    const store = diskObjectStore(root);
    await store.put("a/b.txt", bytes("x"));
    expect(text(await store.getBytes("a/b.txt"))).toBe("x");
    expect(await readdir(path.join(root, "a"))).toEqual(["b.txt"]);
    expect(await readdir(path.join(root, ".partial"))).toEqual([]);
    expect((await store.list("")).folders).toEqual(["a"]);
    await expect(store.put(".partial/x", bytes("x"))).rejects.toThrow(/kept for writes in progress/);
  });

  it("leaves nothing under the key when a streamed write fails", async () => {
    const store = diskObjectStore(path.join(dir, "store"));
    const failing = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(bytes("part"));
        c.error(new Error("connection dropped"));
      },
    });
    await expect(store.put("half.bin", failing)).rejects.toThrow("connection dropped");
    expect(await store.head("half.bin")).toBeNull();
    expect(await readdir(path.join(dir, "store", ".partial"))).toEqual([]);
  });

  it("still writes once on a filesystem without hard links", async () => {
    const fsp = jest.requireActual<typeof import("node:fs/promises")>("node:fs/promises");
    jest.spyOn(fsp, "link").mockRejectedValue(Object.assign(new Error("not supported"), { code: "EPERM" }));
    const store = diskObjectStore(path.join(dir, "store"));
    expect(await store.put("once", bytes("first"), { ifAbsent: true })).toEqual({ existed: false });
    expect(await store.put("once", bytes("second"), { ifAbsent: true })).toEqual({ existed: true });
    expect(text(await store.getBytes("once"))).toBe("first");
    expect(fsp.link).toHaveBeenCalled();
  });

  it("reads files that were already on disk", async () => {
    const root = path.join(dir, "store");
    await mkdir(path.join(root, "old"), { recursive: true });
    await writeFile(path.join(root, "old", "set.pdf"), "pdf");
    const store = diskObjectStore(root);
    expect(text(await store.getBytes("old/set.pdf"))).toBe("pdf");
    expect((await store.list("old")).objects.map((o) => o.name)).toEqual(["set.pdf"]);
  });
});
