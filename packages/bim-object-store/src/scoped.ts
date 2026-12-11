// SPDX-License-Identifier: Apache-2.0
import { ObjectTooLarge } from "./errors";
import { parseObjectKey, type ObjectKey } from "./object-key";
import type { ObjectInfo, ObjectStore, SignReadUrlOptions } from "./object-store";
import { err, ok } from "./result";

/**
 * The part of `store` under `folder`, as a store of its own: its keys are
 * relative to the folder, and none can reach outside it.
 *
 * @param store - The whole store.
 * @param folder - The folder the view is rooted at.
 * @returns The view.
 */
export function scopedObjectStore(store: ObjectStore, folder: ObjectKey): ObjectStore {
  const prefix = `${folder}/`;
  // A parsed key joined under a parsed folder is itself a valid key.
  const inner = (key: ObjectKey) => `${prefix}${key}`;
  const outer = <T extends ObjectInfo>(info: T): T => ({ ...info, key: info.key.slice(prefix.length) });
  const sign = store.signReadUrl?.bind(store);
  return {
    async put(rawKey, body, options) {
      const key = parseObjectKey(rawKey);
      return key._tag === "err" ? key : store.put(inner(key.value), body, options);
    },
    async head(rawKey) {
      const key = parseObjectKey(rawKey);
      if (key._tag === "err") return key;
      const info = await store.head(inner(key.value));
      return info._tag === "ok" && info.value ? ok(outer(info.value)) : info;
    },
    async get(rawKey) {
      const key = parseObjectKey(rawKey);
      if (key._tag === "err") return key;
      const got = await store.get(inner(key.value));
      return got._tag === "ok" && got.value ? ok({ info: outer(got.value.info), body: got.value.body }) : got;
    },
    async getBytes(rawKey, options) {
      const key = parseObjectKey(rawKey);
      if (key._tag === "err") return key;
      const read = await store.getBytes(inner(key.value), options);
      return read._tag === "err" && read.error._tag === "ObjectTooLarge" ? err(new ObjectTooLarge(rawKey, read.error.sizeBytes, read.error.maxBytes)) : read;
    },
    async list(sub, options) {
      let folderKey: string = folder;
      if (sub !== "") {
        const key = parseObjectKey(sub);
        if (key._tag === "err") return key;
        folderKey = inner(key.value);
      }
      const listed = await store.list(folderKey, options);
      return listed._tag === "ok" ? ok({ ...listed.value, objects: listed.value.objects.map(outer) }) : listed;
    },
    async delete(rawKey) {
      const key = parseObjectKey(rawKey);
      return key._tag === "err" ? key : store.delete(inner(key.value));
    },
    async deletePrefix(sub) {
      const key = parseObjectKey(sub);
      return key._tag === "err" ? key : store.deletePrefix(inner(key.value));
    },
    ...(sign
      ? {
          async signReadUrl(rawKey: string, options: SignReadUrlOptions) {
            const key = parseObjectKey(rawKey);
            return key._tag === "err" ? key : sign(inner(key.value), options);
          },
        }
      : {}),
  };
}
