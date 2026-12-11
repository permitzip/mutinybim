// SPDX-License-Identifier: Apache-2.0
/**
 * Where a host keeps stored files: printed and issued sets, exports, kept
 * pictures, underlays. One small interface, so the same code runs on a disk
 * folder (`./disk`), in memory (tests), or on a bucket (an adapter a host
 * supplies). Live models are not stored here: they are rewritten on every
 * change and belong to the model store or the model server.
 *
 * Keys are `/`-separated paths with no `.` or `..` segment, no leading or
 * trailing `/`, no empty segment, no `\` and no control characters. Every
 * store checks them, so a key can never reach outside its store. A folder is
 * a key prefix: `list("a/b")` names what is directly under `a/b/`.
 *
 * A store keeps bytes, not digests. A bucket's ETag is not a content digest;
 * callers compute and record their own (`<alg>:<hex>`, docs/CRYPTOGRAPHY.md).
 */

export interface ObjectInfo {
  readonly key: string;
  readonly sizeBytes: number;
  /** When the bytes were last written (ISO 8601). For write-once objects, when they were stored. */
  readonly modifiedAt: string;
}

export interface ListedObject extends ObjectInfo {
  /** The last segment of the key. */
  readonly name: string;
}

export interface ObjectListing {
  /** Objects directly under the folder, in name order. */
  readonly objects: readonly ListedObject[];
  /** Folder names directly under the folder, in name order. */
  readonly folders: readonly string[];
}

export type ObjectBody = Uint8Array | ReadableStream<Uint8Array>;

export interface PutOptions {
  /** Sent with the object where the backend keeps it (a bucket); a disk store ignores it. */
  readonly contentType?: string;
  /** Write once: when the key is already stored, leave it and report `existed`. */
  readonly ifAbsent?: boolean;
}

export interface SignReadUrlOptions {
  readonly expiresInSeconds: number;
  /** The file name the browser saves the download as. */
  readonly downloadName?: string;
  readonly contentType?: string;
}

export interface ObjectStore {
  /** Store bytes under `key`. With `ifAbsent`, an existing object is kept and `existed` is true. A failed write leaves nothing under `key`. */
  put(key: string, body: ObjectBody, options?: PutOptions): Promise<{ readonly existed: boolean }>;
  /** What is stored under `key`; null when nothing is. */
  head(key: string): Promise<ObjectInfo | null>;
  /** The stored bytes as a stream; null when nothing is stored under `key`. */
  get(key: string): Promise<{ readonly info: ObjectInfo; readonly body: ReadableStream<Uint8Array> } | null>;
  /** The stored bytes, read whole (records and other small files); null when nothing is stored under `key`. */
  getBytes(key: string): Promise<Uint8Array | null>;
  /** What is directly under a folder (`""` is the store's top). A folder that isn't there lists empty. */
  list(folder: string): Promise<ObjectListing>;
  /** Remove one object. Removing a key that isn't stored is not an error. */
  delete(key: string): Promise<void>;
  /** Remove everything under a folder (never the store's top). Removing a folder that isn't there is not an error. */
  deletePrefix(folder: string): Promise<void>;
  /**
   * A short-lived link that reads `key` straight from the backend, for a host
   * to redirect to after its own access check. Only backends that can sign
   * links have it; never a public or long-lived URL.
   */
  signReadUrl?(key: string, options: SignReadUrlOptions): Promise<string>;
}

const CONTROL = /[\u0000-\u001f\u007f]/;
const MAX_KEY_LENGTH = 1024;

/** Why `key` can't be used as an object key, or null when it can. */
function keyProblem(key: string): string | null {
  if (typeof key !== "string" || key === "") return "it is empty";
  if (key.length > MAX_KEY_LENGTH) return `it is longer than ${MAX_KEY_LENGTH} characters`;
  if (key.includes("\\")) return "it contains a backslash";
  if (CONTROL.test(key)) return "it contains a control character";
  for (const segment of key.split("/")) {
    if (segment === "") return "it has an empty segment or a leading or trailing /";
    if (segment === "." || segment === "..") return `it has a "${segment}" segment`;
  }
  return null;
}

/** True when `key` is a usable object key (see the rules at the top of this file). */
export function isObjectKey(key: string): boolean {
  return keyProblem(key) === null;
}

/** Throws unless `key` is a usable object key. */
export function assertObjectKey(key: string): void {
  const problem = keyProblem(key);
  if (problem) throw new Error(`"${key}" can't be a stored file's name: ${problem}.`);
}

/** Throws unless `folder` is the store's top (`""`) or a usable key. Returns the folder's key prefix (`""` or `folder/`). */
export function folderPrefix(folder: string): string {
  if (folder === "") return "";
  assertObjectKey(folder);
  return `${folder}/`;
}

/** Joins key segments with `/`, leaving out empty ones. */
export function joinKey(...parts: readonly string[]): string {
  return parts.filter((p) => p !== "").join("/");
}

/** Every chunk of a stream, as one array. */
export async function readAll(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.byteLength;
  }
  if (chunks.length === 1 && chunks[0]) return chunks[0];
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/** A stream of one array. */
export function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

/**
 * The part of `store` under `folder`, as a store of its own: its keys are
 * relative to the folder, and none can reach outside it.
 */
export function scopedObjectStore(store: ObjectStore, folder: string): ObjectStore {
  const prefix = `${folder}/`;
  assertObjectKey(folder);
  const inner = (key: string) => {
    assertObjectKey(key);
    return `${prefix}${key}`;
  };
  const outer = <T extends ObjectInfo>(info: T): T => ({ ...info, key: info.key.slice(prefix.length) });
  const sign = store.signReadUrl?.bind(store);
  return {
    put: async (key, body, options) => store.put(inner(key), body, options),
    head: async (key) => {
      const info = await store.head(inner(key));
      return info ? outer(info) : null;
    },
    get: async (key) => {
      const got = await store.get(inner(key));
      return got ? { info: outer(got.info), body: got.body } : null;
    },
    getBytes: async (key) => store.getBytes(inner(key)),
    list: async (sub) => {
      const listed = await store.list(sub === "" ? folder : inner(sub));
      return { objects: listed.objects.map(outer), folders: listed.folders };
    },
    delete: async (key) => store.delete(inner(key)),
    deletePrefix: async (sub) => store.deletePrefix(inner(sub)),
    ...(sign ? { signReadUrl: async (key: string, options: SignReadUrlOptions) => sign(inner(key), options) } : {}),
  };
}

/**
 * A store that keeps its objects in memory for as long as it is referenced
 * (tests, demos, one-off runs). `now` sets the time objects are stamped with.
 */
export function memoryObjectStore(now: () => Date = () => new Date()): ObjectStore & { readonly size: number } {
  const objects = new Map<string, { readonly bytes: Uint8Array; readonly modifiedAt: string }>();
  const infoOf = (key: string): ObjectInfo | null => {
    const stored = objects.get(key);
    return stored ? { key, sizeBytes: stored.bytes.byteLength, modifiedAt: stored.modifiedAt } : null;
  };
  return {
    get size() {
      return objects.size;
    },
    async put(key, body, options) {
      assertObjectKey(key);
      const bytes = body instanceof Uint8Array ? body.slice() : await readAll(body);
      if (options?.ifAbsent && objects.has(key)) return { existed: true };
      objects.set(key, { bytes, modifiedAt: now().toISOString() });
      return { existed: false };
    },
    async head(key) {
      assertObjectKey(key);
      return infoOf(key);
    },
    async get(key) {
      assertObjectKey(key);
      const info = infoOf(key);
      const stored = objects.get(key);
      return info && stored ? { info, body: streamOf(stored.bytes.slice()) } : null;
    },
    async getBytes(key) {
      assertObjectKey(key);
      return objects.get(key)?.bytes.slice() ?? null;
    },
    async list(folder) {
      const prefix = folderPrefix(folder);
      const found: ListedObject[] = [];
      const folders = new Set<string>();
      for (const key of objects.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash >= 0) folders.add(rest.slice(0, slash));
        else {
          const info = infoOf(key);
          if (info) found.push({ ...info, name: rest });
        }
      }
      return {
        objects: found.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
        folders: [...folders].sort(),
      };
    },
    async delete(key) {
      assertObjectKey(key);
      objects.delete(key);
    },
    async deletePrefix(folder) {
      assertObjectKey(folder);
      const prefix = `${folder}/`;
      for (const key of [...objects.keys()]) if (key.startsWith(prefix)) objects.delete(key);
    },
  };
}
