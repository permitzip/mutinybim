// SPDX-License-Identifier: Apache-2.0
/**
 * An object store on a disk folder: each key is a file under the folder, its
 * segments the folders on the way. Node only.
 *
 * A write goes to a file in `<root>/.partial/` first and is then moved into
 * place in one step, so a reader never sees part of a file and a failed write
 * leaves nothing under its key. A write-once put moves it with a hard link,
 * which fails when the key is already there, so of two writers racing for one
 * key exactly one wins. On a filesystem without hard links (some network and
 * mounted volumes) it renames instead, after checking the key is free: still
 * published in one step, and a retry still finds the first write, but two
 * writers racing for one key at the same moment can both succeed, the later
 * one replacing the earlier.
 *
 * Symbolic links never take a key outside the folder: an operation whose path
 * resolves outside it fails, and listings leave links out.
 */
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { link as hardLink, lstat, mkdir, open, readdir, realpath, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { InvalidObjectKey, ObjectStoreUnavailable, ObjectTooLarge, type ObjectStoreOperation } from "./errors";
import { isObjectKey, parseObjectFolder, parseObjectKey, type ObjectKey } from "./object-key";
import type { ObjectInfo, ObjectStore, StoredObject } from "./object-store";
import { pageOf, type FolderEntry } from "./paging";
import { err, ok, type Result } from "./result";

/** Where writes in progress are kept, at the store's top. No key may start with it. */
const PARTIAL = ".partial";
const BACKEND = "disk";

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : undefined;
}
const isMissing = (error: unknown) => errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR";
/** A filesystem that can't hard-link. */
const noHardLinks = (error: unknown) => ["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EXDEV"].includes(errorCode(error) ?? "");

function failed(operation: ObjectStoreOperation, key: string, cause: unknown) {
  const code = errorCode(cause);
  return err(new ObjectStoreUnavailable(operation, key, BACKEND, code ? `the disk answered ${code}` : "the disk refused", cause));
}
const escaped = (operation: ObjectStoreOperation, key: string) => err(new ObjectStoreUnavailable(operation, key, BACKEND, "a symbolic link leads outside the store"));

/** A key this store can keep: a parsed key that isn't in its write folder. */
function diskKey(key: string): Result<ObjectKey, InvalidObjectKey> {
  const parsed = parseObjectKey(key);
  if (parsed._tag === "ok" && parsed.value.split("/")[0] === PARTIAL) return err(new InvalidObjectKey(key, `"${PARTIAL}" is kept for writes in progress`));
  return parsed;
}

/**
 * Where `key` is, or would be, kept by `diskObjectStore(root)`: for a local
 * server's file:// links.
 *
 * @param root - The store's folder.
 * @param key - The key.
 * @returns The file's path, or `InvalidObjectKey` for a key no disk store accepts.
 */
export function diskPathOf(root: string, key: string): Result<string, InvalidObjectKey> {
  const parsed = diskKey(key);
  return parsed._tag === "err" ? parsed : ok(path.join(path.resolve(root), ...parsed.value.split("/")));
}

/** How a disk store reaches the filesystem, where a caller needs to choose. */
export interface DiskObjectStoreOptions {
  /** Makes the hard link a write-once put moves its file into place with (default: `fs.promises.link`). */
  readonly link?: (existingPath: string, newPath: string) => Promise<void>;
}

/**
 * An object store on the folder `root` (made when first written to).
 *
 * @param root - The folder the store keeps its files in.
 * @param options - How it reaches the filesystem.
 * @returns The store.
 */
export function diskObjectStore(root: string, options: DiskObjectStoreOptions = {}): ObjectStore {
  const base = path.resolve(root);
  const link = options.link ?? hardLink;
  const fileOf = (key: ObjectKey) => path.join(base, ...key.split("/"));
  const infoOf = (key: string, info: { size: number; mtime: Date }): ObjectInfo => ({ key, sizeBytes: info.size, modifiedAt: info.mtime.toISOString() });

  /** True when `full`, or the deepest part of it that exists, resolves outside the store's folder. */
  async function escapes(full: string): Promise<boolean> {
    let realBase: string;
    try {
      realBase = await realpath(base);
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
    for (let probe = full; ; probe = path.dirname(probe)) {
      try {
        const real = await realpath(probe);
        return real !== realBase && !real.startsWith(realBase + path.sep);
      } catch (error) {
        if (!isMissing(error) || path.dirname(probe) === probe) throw error;
      }
    }
  }

  /** Publish `partial` at `target` unless something is there: true when it was. */
  async function placeOnce(partial: string, target: string): Promise<boolean> {
    try {
      await link(partial, target);
      return false;
    } catch (error) {
      if (errorCode(error) === "EEXIST") return true;
      if (!noHardLinks(error)) throw error;
    }
    // No hard links here: check, then rename (one step for readers; see the note at the top).
    try {
      await lstat(target);
      return true;
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    await rename(partial, target);
    return false;
  }

  async function head(rawKey: string): Promise<Result<ObjectInfo | null, InvalidObjectKey | ObjectStoreUnavailable>> {
    const key = diskKey(rawKey);
    if (key._tag === "err") return key;
    const file = fileOf(key.value);
    try {
      if (await escapes(file)) return escaped("head", rawKey);
      const info = await stat(file);
      return ok(info.isFile() ? infoOf(key.value, info) : null);
    } catch (error) {
      return isMissing(error) ? ok(null) : failed("head", rawKey, error);
    }
  }

  return {
    head,

    async put(rawKey, body, putOptions) {
      const key = diskKey(rawKey);
      if (key._tag === "err") return key;
      if (putOptions?.ifAbsent) {
        const existing = await head(rawKey);
        if (existing._tag === "err") return existing;
        if (existing.value) {
          if (!(body instanceof Uint8Array)) await body.cancel();
          return ok({ existed: true });
        }
      }
      const target = fileOf(key.value);
      const partial = path.join(base, PARTIAL, randomUUID());
      try {
        if (await escapes(target)) return escaped("put", rawKey);
        await mkdir(path.dirname(partial), { recursive: true });
        if (body instanceof Uint8Array) await writeFile(partial, body, { flag: "wx" });
        // SAFETY: Node's web ReadableStream and the DOM lib's are the same runtime class; TypeScript sees two declarations.
        else await pipeline(Readable.fromWeb(body as NodeReadableStream<Uint8Array>), createWriteStream(partial, { flags: "wx" }));
        await mkdir(path.dirname(target), { recursive: true });
        if (!putOptions?.ifAbsent) {
          await rename(partial, target);
          return ok({ existed: false });
        }
        return ok({ existed: await placeOnce(partial, target) });
      } catch (error) {
        return failed("put", rawKey, error);
      } finally {
        await rm(partial, { force: true });
      }
    },

    async get(rawKey) {
      const key = diskKey(rawKey);
      if (key._tag === "err") return key;
      const file = fileOf(key.value);
      try {
        if (await escapes(file)) return escaped("get", rawKey);
        const handle = await open(file, "r");
        const info = await handle.stat();
        if (!info.isFile()) {
          await handle.close();
          return ok(null);
        }
        // SAFETY: Node's web ReadableStream and the DOM lib's are the same runtime class; TypeScript sees two declarations.
        const body = Readable.toWeb(handle.createReadStream()) as unknown as ReadableStream<Uint8Array>;
        const stored: StoredObject = { info: infoOf(key.value, info), body };
        return ok(stored);
      } catch (error) {
        return isMissing(error) || errorCode(error) === "EISDIR" ? ok(null) : failed("get", rawKey, error);
      }
    },

    async getBytes(rawKey, getOptions) {
      const key = diskKey(rawKey);
      if (key._tag === "err") return key;
      const file = fileOf(key.value);
      try {
        if (await escapes(file)) return escaped("get", rawKey);
        const handle = await open(file, "r");
        try {
          const info = await handle.stat();
          if (!info.isFile()) return ok(null);
          const max = getOptions?.maxBytes;
          if (max !== undefined && info.size > max) return err(new ObjectTooLarge(rawKey, info.size, max));
          return ok(new Uint8Array(await handle.readFile()));
        } finally {
          await handle.close();
        }
      } catch (error) {
        return isMissing(error) || errorCode(error) === "EISDIR" ? ok(null) : failed("get", rawKey, error);
      }
    },

    async list(rawFolder, listOptions) {
      const folder = parseObjectFolder(rawFolder);
      if (folder._tag === "err") return folder;
      const dir = folder.value._tag === "top" ? base : fileOf(folder.value.key);
      const { prefix } = folder.value;
      try {
        if (await escapes(dir)) return escaped("list", rawFolder);
        const entries: FolderEntry[] = [];
        for (const name of await readdir(dir)) {
          if ((prefix === "" && name === PARTIAL) || !isObjectKey(name)) continue;
          let info;
          try {
            // lstat, not stat: a symbolic link is left out rather than followed.
            info = await lstat(path.join(dir, name));
          } catch (error) {
            if (isMissing(error)) continue;
            throw error;
          }
          if (info.isFile()) entries.push({ _tag: "object", object: { ...infoOf(`${prefix}${name}`, info), name } });
          else if (info.isDirectory()) entries.push({ _tag: "folder", name });
        }
        return ok(pageOf(entries, listOptions));
      } catch (error) {
        return isMissing(error) ? ok({ objects: [], folders: [] }) : failed("list", rawFolder, error);
      }
    },

    async delete(rawKey) {
      const key = diskKey(rawKey);
      if (key._tag === "err") return key;
      const file = fileOf(key.value);
      try {
        if (await escapes(file)) return escaped("delete", rawKey);
        await unlink(file);
        return ok(undefined);
      } catch (error) {
        return isMissing(error) ? ok(undefined) : failed("delete", rawKey, error);
      }
    },

    async deletePrefix(rawFolder) {
      const folder = diskKey(rawFolder);
      if (folder._tag === "err") return folder;
      const dir = fileOf(folder.value);
      try {
        if (await escapes(dir)) return escaped("deletePrefix", rawFolder);
        await rm(dir, { recursive: true, force: true });
        return ok(undefined);
      } catch (error) {
        return failed("deletePrefix", rawFolder, error);
      }
    },
  };
}
