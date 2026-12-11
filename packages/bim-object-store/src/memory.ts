// SPDX-License-Identifier: Apache-2.0
import { ObjectStoreUnavailable, ObjectTooLarge } from "./errors";
import { parseObjectFolder, parseObjectKey } from "./object-key";
import type { ObjectInfo, ObjectStore } from "./object-store";
import { pageOf, type FolderEntry } from "./paging";
import { err, ok } from "./result";
import { readAll, streamOf } from "./streams";

/** A store held in memory, and how many objects it holds. */
export interface MemoryObjectStore extends ObjectStore {
  /** How many objects are stored. */
  readonly size: number;
}

/**
 * A store that keeps its objects in memory for as long as it is referenced
 * (tests, demos, one-off runs).
 *
 * @param now - The clock objects are stamped with.
 * @returns An empty store.
 */
export function memoryObjectStore(now: () => Date = () => new Date()): MemoryObjectStore {
  const objects = new Map<string, { readonly bytes: Uint8Array; readonly modifiedAt: string; readonly contentType: string | undefined }>();
  const infoOf = (key: string): ObjectInfo | null => {
    const stored = objects.get(key);
    if (!stored) return null;
    const info: ObjectInfo = { key, sizeBytes: stored.bytes.byteLength, modifiedAt: stored.modifiedAt };
    return stored.contentType === undefined ? info : { ...info, contentType: stored.contentType };
  };
  return {
    get size() {
      return objects.size;
    },
    async put(rawKey, body, options) {
      const key = parseObjectKey(rawKey);
      if (key._tag === "err") return key;
      let bytes: Uint8Array;
      try {
        bytes = body instanceof Uint8Array ? body.slice() : await readAll(body);
      } catch (cause) {
        return err(new ObjectStoreUnavailable("put", rawKey, "memory", "the bytes to store couldn't be read", cause));
      }
      if (options?.ifAbsent && objects.has(key.value)) return ok({ existed: true });
      objects.set(key.value, { bytes, modifiedAt: now().toISOString(), contentType: options?.contentType });
      return ok({ existed: false });
    },
    async head(rawKey) {
      const key = parseObjectKey(rawKey);
      return key._tag === "err" ? key : ok(infoOf(key.value));
    },
    async get(rawKey) {
      const key = parseObjectKey(rawKey);
      if (key._tag === "err") return key;
      const info = infoOf(key.value);
      const stored = objects.get(key.value);
      return ok(info && stored ? { info, body: streamOf(stored.bytes.slice()) } : null);
    },
    async getBytes(rawKey, options) {
      const key = parseObjectKey(rawKey);
      if (key._tag === "err") return key;
      const stored = objects.get(key.value);
      if (!stored) return ok(null);
      const max = options?.maxBytes;
      if (max !== undefined && stored.bytes.byteLength > max) return err(new ObjectTooLarge(rawKey, stored.bytes.byteLength, max));
      return ok(stored.bytes.slice());
    },
    async list(rawFolder, options) {
      const folder = parseObjectFolder(rawFolder);
      if (folder._tag === "err") return folder;
      const { prefix } = folder.value;
      const entries: FolderEntry[] = [];
      const folders = new Set<string>();
      for (const key of objects.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const slash = rest.indexOf("/");
        const info = slash < 0 ? infoOf(key) : null;
        if (slash >= 0) folders.add(rest.slice(0, slash));
        else if (info) entries.push({ _tag: "object", object: { ...info, name: rest } });
      }
      for (const name of folders) entries.push({ _tag: "folder", name });
      return ok(pageOf(entries, options));
    },
    async delete(rawKey) {
      const key = parseObjectKey(rawKey);
      if (key._tag === "err") return key;
      objects.delete(key.value);
      return ok(undefined);
    },
    async deletePrefix(rawFolder) {
      const folder = parseObjectKey(rawFolder);
      if (folder._tag === "err") return folder;
      const prefix = `${folder.value}/`;
      for (const key of [...objects.keys()]) if (key.startsWith(prefix)) objects.delete(key);
      return ok(undefined);
    },
  };
}
