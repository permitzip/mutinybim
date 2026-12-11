/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
import { link, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { diskObjectStore, diskPathOf } from "../src/disk";
import { memoryObjectStore } from "../src/memory";
import { isObjectKey, parseObjectKey } from "../src/object-key";
import { ok, valueOrThrow } from "../src/result";
import { scopedObjectStore } from "../src/scoped";
import { describeObjectStore } from "./contract";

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
    expect(parseObjectKey(key)).toEqual(ok(key));
  });
  it.each(["", "/a", "a/", "a//b", "../a", "a/../b", "a/./b", ".", "..", "a\\b", "a\u0000b", "a\nb", "x".repeat(1025)])("refuses %p, saying why", (key) => {
    expect(isObjectKey(key)).toBe(false);
    const parsed = parseObjectKey(key);
    expect(parsed._tag === "err" && parsed.error._tag === "InvalidObjectKey" && parsed.error.message.startsWith(`"${key}" can't be a stored file's name: `)).toBe(true);
  });
});

describeObjectStore("memory", () => memoryObjectStore());
describeObjectStore("disk", () => diskObjectStore(path.join(dir, "store")));
describeObjectStore("disk without hard links", () => diskObjectStore(path.join(dir, "store"), {
  link: async () => {
    throw Object.assign(new Error("hard links are not supported here"), { code: "EPERM" });
  },
}), { exclusiveWriteOnce: false });
describeObjectStore("scoped", () => scopedObjectStore(memoryObjectStore(), valueOrThrow(parseObjectKey("people/alex"))));

describe("scoped store", () => {
  it("keeps keys relative to its folder and can't reach outside it", async () => {
    const whole = memoryObjectStore();
    await whole.put("other/secret.txt", bytes("no"));
    const alex = scopedObjectStore(whole, valueOrThrow(parseObjectKey("alex/sets")));
    await alex.put("a/b.pdf", bytes("pdf"));
    expect(text(valueOrThrow(await whole.getBytes("alex/sets/a/b.pdf")))).toBe("pdf");
    expect(valueOrThrow(await alex.head("a/b.pdf"))).toEqual(expect.objectContaining({ key: "a/b.pdf", sizeBytes: 3 }));
    expect(valueOrThrow(await alex.list("a")).objects.map((o) => [o.key, o.name])).toEqual([["a/b.pdf", "b.pdf"]]);
    expect(valueOrThrow(await alex.list("")).folders).toEqual(["a"]);
    expect(await alex.getBytes("../../other/secret.txt")).toEqual({ _tag: "err", error: expect.objectContaining({ _tag: "InvalidObjectKey" }) });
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
    expect(valueOrThrow(diskPathOf(root, "a/b.txt"))).toBe(path.join(root, "a", "b.txt"));
    expect(await readdir(path.join(root, "a"))).toEqual(["b.txt"]);
    expect(await readdir(path.join(root, ".partial"))).toEqual([]);
    expect(valueOrThrow(await store.list("")).folders).toEqual(["a"]);
    const refused = await store.put(".partial/x", bytes("x"));
    expect(refused._tag === "err" && refused.error.message).toMatch(/kept for writes in progress/);
    expect(diskPathOf(root, "../x")._tag).toBe("err");
  });

  it("reports a streamed write that fails as a value and leaves nothing under the key", async () => {
    const store = diskObjectStore(path.join(dir, "store"));
    const failing = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(bytes("part"));
        c.error(new Error("connection dropped"));
      },
    });
    const result = await store.put("half.bin", failing);
    expect(result).toEqual({ _tag: "err", error: expect.objectContaining({ _tag: "ObjectStoreUnavailable", operation: "put", key: "half.bin", backend: "disk" }) });
    expect(result._tag === "err" && result.error.cause).toEqual(new Error("connection dropped"));
    expect(await store.head("half.bin")).toEqual(ok(null));
    expect(await readdir(path.join(dir, "store", ".partial"))).toEqual([]);
  });

  it("reports a filesystem failure as a value naming the operation and the error code", async () => {
    const root = path.join(dir, "store");
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, "a"), "a file where a folder is needed");
    const store = diskObjectStore(root);
    const result = await store.put("a/b.txt", bytes("x"));
    expect(result).toEqual({ _tag: "err", error: expect.objectContaining({ _tag: "ObjectStoreUnavailable", operation: "put", detail: "the disk answered EEXIST" }) });
  });

  it("reads files that were already on disk", async () => {
    const root = path.join(dir, "store");
    await mkdir(path.join(root, "old"), { recursive: true });
    await writeFile(path.join(root, "old", "set.pdf"), "pdf");
    const store = diskObjectStore(root);
    expect(text(valueOrThrow(await store.getBytes("old/set.pdf")))).toBe("pdf");
    expect(valueOrThrow(await store.list("old")).objects.map((o) => o.name)).toEqual(["set.pdf"]);
  });

  it("uses the link it is given for write-once puts", async () => {
    const linked: string[] = [];
    const store = diskObjectStore(path.join(dir, "store"), {
      link: async (from, to) => {
        linked.push(path.relative(dir, to));
        await link(from, to);
      },
    });
    await store.put("once.txt", bytes("x"), { ifAbsent: true });
    await store.put("plain.txt", bytes("x"));
    expect(linked).toEqual([path.join("store", "once.txt")]);
  });

  it("keeps the first write on a filesystem without hard links", async () => {
    const store = diskObjectStore(path.join(dir, "store"), {
      link: async () => {
        throw Object.assign(new Error("hard links are not supported here"), { code: "ENOTSUP" });
      },
    });
    expect(await store.put("once.txt", bytes("first"), { ifAbsent: true })).toEqual(ok({ existed: false }));
    expect(await store.put("once.txt", bytes("second"), { ifAbsent: true })).toEqual(ok({ existed: true }));
    expect(await readFile(path.join(dir, "store", "once.txt"), "utf8")).toBe("first");
    expect(await readdir(path.join(dir, "store", ".partial"))).toEqual([]);
  });

  it("never follows a symbolic link outside its folder, and leaves links out of listings", async () => {
    const root = path.join(dir, "store");
    const outside = path.join(dir, "outside");
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, "secret.txt"), "secret");
    await mkdir(root, { recursive: true });
    await symlink(outside, path.join(root, "away"));
    await symlink(path.join(outside, "secret.txt"), path.join(root, "secret.txt"));
    const store = diskObjectStore(root);
    const escapedLink = { _tag: "err", error: expect.objectContaining({ _tag: "ObjectStoreUnavailable", detail: "a symbolic link leads outside the store" }) };
    expect(await store.getBytes("away/secret.txt")).toEqual(escapedLink);
    expect(await store.get("secret.txt")).toEqual(escapedLink);
    expect(await store.head("away/secret.txt")).toEqual(escapedLink);
    expect(await store.put("away/new.txt", bytes("x"))).toEqual(escapedLink);
    expect(await store.list("away")).toEqual(escapedLink);
    expect(await store.delete("secret.txt")).toEqual(escapedLink);
    expect(await store.deletePrefix("away")).toEqual(escapedLink);
    expect(await readdir(outside)).toEqual(["secret.txt"]);
    expect(valueOrThrow(await store.list(""))).toEqual({ objects: [], folders: [] });
  });

  it("follows a symbolic link that stays inside its folder", async () => {
    const root = path.join(dir, "store");
    const store = diskObjectStore(root);
    await store.put("real/a.txt", bytes("a"));
    await symlink(path.join(root, "real"), path.join(root, "alias"));
    expect(text(valueOrThrow(await store.getBytes("alias/a.txt")))).toBe("a");
  });

  it("works when its own folder is reached through a symbolic link", async () => {
    await mkdir(path.join(dir, "real-root"));
    await symlink(path.join(dir, "real-root"), path.join(dir, "linked-root"));
    const store = diskObjectStore(path.join(dir, "linked-root"));
    expect(await store.put("a/b.txt", bytes("x"))).toEqual(ok({ existed: false }));
    expect(text(valueOrThrow(await store.getBytes("a/b.txt")))).toBe("x");
  });
});
