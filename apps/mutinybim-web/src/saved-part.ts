// SPDX-License-Identifier: Apache-2.0
/** Finds one part of a JSON file without reading the rest into memory. */
import type { FileHandle } from "node:fs/promises";
import type { Summarized } from "./model-summary";

export interface PartRange {
  readonly start: number;
  /** Just past the last byte. */
  readonly end: number;
}

const PIECE = 1024 * 1024;
const QUOTE = 34, BACKSLASH = 92, COLON = 58, COMMA = 44;
const OPEN_OBJECT = 123, CLOSE_OBJECT = 125, OPEN_LIST = 91, CLOSE_LIST = 93;

/**
 * Where the value at `keys` is, read from the start and no further than its end. Null when the file ends first or has no
 * such key. It looks at structure only: whoever parses the part finds out whether that is sound.
 */
export async function partOf(handle: Pick<FileHandle, "read">, keys: readonly string[]): Promise<PartRange | null> {
  const piece = Buffer.allocUnsafe(PIECE);
  let depth = 0, matched = 0, start = -1;
  let inText = false, escaped = false, wantsKey = false;
  /** Bytes of the key being read, when it is one that could match. */
  let key: number[] | null = null;
  /** The next colon follows the key looked for. */
  let isNext = false;
  for (let from = 0; ;) {
    const { bytesRead } = await handle.read(piece, 0, PIECE, from);
    if (bytesRead === 0) return null;
    for (let i = 0; i < bytesRead; i++) {
      const c = piece[i] ?? 0;
      if (inText) {
        if (escaped) escaped = false;
        else if (c === BACKSLASH) escaped = true;
        else if (c === QUOTE) {
          inText = false;
          if (key) {
            isNext = Buffer.from(key).toString("utf8") === keys[matched];
            key = null;
          }
          continue;
        }
        key?.push(c);
        continue;
      }
      if (c <= 32) continue;
      // The first byte of the value after the last key.
      if (start < 0 && matched === keys.length) start = from + i;
      if (c === COLON) {
        if (isNext) matched += 1;
        isNext = false;
      } else if (c === QUOTE) {
        inText = true;
        // Only keys of the object the last match opened: one deeper than that, never a key of the same name further in.
        if (wantsKey && start < 0 && depth === matched + 1) key = [];
        wantsKey = false;
      } else if (c === OPEN_OBJECT || c === OPEN_LIST) {
        depth += 1;
        wantsKey = c === OPEN_OBJECT;
      } else if (c === CLOSE_OBJECT || c === CLOSE_LIST || c === COMMA) {
        if (start >= 0 && depth === keys.length) return { start, end: from + i };
        // The last key's value ended, and the next key wasn't in it.
        if (start < 0 && matched > 0 && depth <= matched) return null;
        isNext = false;
        wantsKey = c === COMMA;
        if (c !== COMMA) depth -= 1;
      }
    }
    from += bytesRead;
  }
}

const MAIN = ["host", "main", "head"] as const;

function isMain(value: unknown): value is Summarized {
  return typeof value === "object" && value !== null && "revision" in value && typeof value.revision === "number"
    && "elements" in value && typeof value.elements === "object" && value.elements !== null
    && "connections" in value && Array.isArray(value.connections);
}

/** Main as a saved model file holds it, or the whole file for one of the first, which held nothing else. Throws when it isn't there. */
export async function mainOf(handle: Pick<FileHandle, "read" | "stat">): Promise<Summarized> {
  const { size } = await handle.stat();
  const range = await partOf(handle, ["format"]) ? await partOf(handle, MAIN) : { start: 0, end: size };
  const main: unknown = range ? JSON.parse((await readRange(handle, range)).toString("utf8")) : null;
  if (!isMain(main)) throw new Error("This file holds no model.");
  // A file cut short can still hold all of Main. Opening it would fail, so it has no summary either.
  if ((await readRange(handle, { start: Math.max(0, size - 64), end: size })).toString("latin1").trimEnd().at(-1) !== "}") throw new Error("This file is cut short.");
  return main;
}

async function readRange(handle: Pick<FileHandle, "read">, { start, end }: PartRange): Promise<Buffer> {
  const bytes = Buffer.allocUnsafe(end - start);
  for (let at = 0; at < bytes.length;) {
    const { bytesRead } = await handle.read(bytes, at, bytes.length - at, start + at);
    if (bytesRead === 0) throw new Error("This file ended early.");
    at += bytesRead;
  }
  return bytes;
}
