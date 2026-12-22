// SPDX-License-Identifier: Apache-2.0
import type { FileHandle } from "node:fs/promises";
import type { Changeset, ModelState } from "@permitzip/bim-kernel";
import type { InMemoryHostSnapshot } from "@permitzip/bim-sync";

const COMMA = Buffer.from(",");
/** Encoding lets other work in after this long. */
const PAUSE_AFTER_MS = 12;
/** Most a model keeps. A larger history is still saved whole: what is past this is encoded again on every save. */
const BYTES_KEPT_PER_MODEL = 128 * 1024 * 1024;
/** Models that keep their bytes at once in this process. The one saved longest ago encodes everything on its next save. */
const MODELS_KEPT = 8;
/** Models keeping bytes, the one saved longest ago first. */
const keeping = new Set<ModelFileBytes>();

/**
 * The bytes of a saved model file, exactly as `JSON.stringify` writes it.
 *
 * Every save writes Main, its history and the history of every branch, and
 * almost all of that is what the last save wrote: a changeset never changes
 * once it is made, and a head is replaced, not edited. So each is encoded
 * once and its bytes are kept for as long as the object itself is. A save then
 * encodes the new changeset, the head if it moved, and the small records.
 *
 * A save writes the kept bytes from where they are instead of joining them
 * first. They are plain memory beside the JavaScript heap, at most the size of
 * the model's file, for the few models saved last.
 */
export class ModelFileBytes {
  private changesets = new WeakMap<Changeset, Buffer>();
  private head: { readonly of: ModelState; readonly bytes: Buffer } | null = null;
  /** Bytes of the changesets kept. The head's come on top: only the last one is kept. */
  keptBytes = 0;
  /** Changesets and heads encoded so far, for tests and measurements. */
  encodedCount = 0;

  constructor(private readonly limit = BYTES_KEPT_PER_MODEL) {}

  private encoded(value: Changeset | ModelState): Buffer {
    this.encodedCount += 1;
    return Buffer.from(JSON.stringify(value));
  }

  private headBytes(head: ModelState): Buffer {
    if (this.head?.of !== head) this.head = { of: head, bytes: this.encoded(head) };
    return this.head.bytes;
  }

  private changesetBytes(changeset: Changeset): Buffer {
    const kept = this.changesets.get(changeset);
    if (kept) return kept;
    const bytes = this.encoded(changeset);
    // Another save can have evicted this model while its encoder was paused.
    if (keeping.has(this) && this.keptBytes + bytes.length <= this.limit) {
      this.changesets.set(changeset, bytes);
      this.keptBytes += bytes.length;
    }
    return bytes;
  }

  private drop(): void {
    this.changesets = new WeakMap();
    this.head = null;
    this.keptBytes = 0;
  }

  /** This model was saved just now: it keeps its bytes, and the one saved longest ago lets go of its own. */
  private keep(): void {
    keeping.delete(this);
    keeping.add(this);
    for (const oldest of keeping) {
      if (keeping.size <= MODELS_KEPT) break;
      keeping.delete(oldest);
      oldest.drop();
    }
  }

  /** The model is no longer served. */
  release(): void {
    keeping.delete(this);
    this.drop();
  }

  /**
   * `format`, then the host's snapshot, then `rest` in its own order. The first save after a model opens encodes all of
   * its history: this pauses for other work as it goes, and reads only what `host` and `rest` held when it was called.
   */
  async encode(format: string, host: InMemoryHostSnapshot, rest: Readonly<Record<string, unknown>>): Promise<readonly Buffer[]> {
    this.keep();
    const parts: Buffer[] = [];
    const text = (words: string) => parts.push(Buffer.from(words));
    const registry = JSON.stringify(host.registry);
    const after = Object.entries(rest).flatMap(([name, value]) => value === undefined ? [] : [`,${JSON.stringify(name)}:${JSON.stringify(value)}`]);
    let since = performance.now();
    const list = async (history: readonly Changeset[]) => {
      text("[");
      for (const [i, changeset] of history.entries()) {
        if (i > 0) parts.push(COMMA);
        parts.push(this.changesetBytes(changeset));
        if (performance.now() - since < PAUSE_AFTER_MS) continue;
        await new Promise<void>(resume => setImmediate(resume));
        since = performance.now();
      }
      text("]");
    };
    text(`{"format":${JSON.stringify(format)},"host":{"main":{"head":`);
    parts.push(this.headBytes(host.main.head));
    text(`,"history":`);
    await list(host.main.history);
    text(`},"registry":${registry},"copies":{`);
    for (const [i, [modelId, own]] of Object.entries(host.copies).entries()) {
      text(`${i > 0 ? "," : ""}${JSON.stringify(modelId)}:`);
      await list(own);
    }
    text(`}}${after.join("")}}`);
    return parts;
  }
}

/** Buffers given to the system in one call. */
const PARTS_PER_WRITE = 1024;

/** Writes every byte of `parts`, in order, at the handle's position. */
export async function writeParts(handle: Pick<FileHandle, "write" | "writev">, parts: readonly Buffer[]): Promise<void> {
  for (let start = 0; start < parts.length; start += PARTS_PER_WRITE) {
    const group = parts.slice(start, start + PARTS_PER_WRITE);
    const size = group.reduce((sum, part) => sum + part.length, 0);
    const { bytesWritten } = await handle.writev(group);
    if (bytesWritten === size) continue;
    // The system may take only part of a write.
    // Continue in the original buffers. Concatenating the group could double
    // the memory needed for a large model just when the filesystem is full.
    let skip = bytesWritten;
    for (const part of group) {
      if (skip >= part.length) {
        skip -= part.length;
        continue;
      }
      for (let at = skip; at < part.length;) {
        const more = await handle.write(part, at, part.length - at);
        if (more.bytesWritten === 0) throw new Error("[mutinybim-web] the model file could not be written in full");
        at += more.bytesWritten;
      }
      skip = 0;
    }
  }
}
