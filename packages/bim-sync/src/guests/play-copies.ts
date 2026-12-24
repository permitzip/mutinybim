import { makePlayCopy, updatePlayCopy, type ModelState, type PlayCopy, type PlayLeftOut } from "@permitzip/bim-kernel";
import type { GuestServerMessage } from "./protocol";

/** How long the copy may be worked on before everyone else's messages get their turn. */
const TURN_MS = 8;
/** Edits arrive in bursts (a drag, a script). Guests hear of a burst once. */
const SETTLE_MS = 150;
const TRY_AGAIN_MS = 2000;
/** An edit of more than this is made into a fresh copy, which is made a bit at a time. */
const CHANGE_IDS = 500;
/** Past this, one change costs a guest more than a fresh copy, which is compressed. */
const CHANGE_CHARS = 512 * 1024;
/** Changes kept for people who join after the copy was packed. Past this many it is packed again. */
const KEPT_CHANGES = 64;
/** A multiple of three, so each piece is whole base64. */
const PIECE_BYTES = 192 * 1024;

/** One packed copy and every change since, ready to send: the same text for everyone who joins. */
interface Packed {
  readonly pieces: Promise<readonly string[]>;
  readonly since: string[];
}

export interface PlayCopiesPort {
  head(): Promise<ModelState>;
  /** To every guest who has the building. */
  changed(text: string): void;
  /** Everything they have is out of date: send the copy again. */
  replaced(): void;
}

/** The link closed before the copy was ready. Not a fault: whoever waited for it is out too. */
export class GuestsClosed extends Error {}

const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const message = (sent: GuestServerMessage): string => JSON.stringify(sent);

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

/**
 * Its JSON, compressed as it is written, so a big building is never one long
 * text in memory. An edit can land while this runs. What it changed is sent
 * after the copy too, so it doesn't matter which of the two versions is in it.
 * Stops where it is once nobody wants it.
 */
async function gzipped(copy: PlayCopy, wanted: () => boolean): Promise<Uint8Array> {
  const zip = new CompressionStream("gzip");
  const out = new Response(zip.readable).arrayBuffer();
  const writer = zip.writable.getWriter();
  const encoder = new TextEncoder();
  const { elements, ...model } = copy.model;
  let text = `{"startViewId":${JSON.stringify(copy.startViewId)},"model":${JSON.stringify(model).slice(0, -1)},"elements":{`;
  let first = true;
  let since = performance.now();
  for (const id in elements) {
    text += `${first ? "" : ","}${JSON.stringify(id)}:${JSON.stringify(elements[id])}`;
    first = false;
    if (performance.now() - since < TURN_MS) continue;
    await writer.write(encoder.encode(text));
    text = "";
    await turn();
    if (!wanted()) {
      out.catch(() => undefined);
      await writer.abort();
      throw new Error("the guests' copy was replaced while it was being packed");
    }
    since = performance.now();
  }
  await writer.write(encoder.encode(`${text}}}}`));
  await writer.close();
  return new Uint8Array(await out);
}

async function piecesOf(copy: PlayCopy, wanted: () => boolean): Promise<readonly string[]> {
  const bytes = await gzipped(copy, wanted);
  const count = Math.ceil(bytes.length / PIECE_BYTES);
  return Array.from({ length: count }, (_, index) =>
    message({ type: "play_copy", revision: copy.model.revision, index, count, data: base64(bytes.subarray(index * PIECE_BYTES, (index + 1) * PIECE_BYTES)) }));
}

/**
 * The building as guests may have it, for one open model. It is made once,
 * however many of them come in, and follows the edits after that. Nothing of
 * it is kept while nobody may come in.
 */
export class PlayCopies {
  private opened = false;
  private copy: PlayCopy | null = null;
  private making: Promise<PlayCopy> | null = null;
  private packed: Packed | null = null;
  private readonly touched = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private following = false;
  /** Counts what makes work already under way worthless. */
  private round = 0;
  private view: string | null = null;

  constructor(private readonly port: PlayCopiesPort) {}

  /** Guests may come in, and start in this view (or the one the model has for them). Done once their copy is made. */
  async open(startViewId: string | null): Promise<void> {
    this.opened = true;
    if (startViewId !== this.view) {
      this.view = startViewId;
      this.restart();
    }
    await this.made();
  }

  /** What stays out of their copy as it is now, edits included. */
  async leftOut(): Promise<PlayLeftOut> {
    return (await this.made()).leftOut;
  }

  /** Nobody may come in. What was under way ends unfinished, and whoever waits for it gets `GuestsClosed`. */
  close(): void {
    this.opened = false;
    this.view = null;
    this.forget();
  }

  private forget(): void {
    this.round += 1;
    this.copy = null;
    this.packed = null;
    this.making = null;
    this.touched.clear();
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** The model was replaced under everyone (a branch moved onto a newer Main), so nothing made from it holds. */
  restart(): void {
    const had = this.copy !== null;
    this.forget();
    if (had) this.port.replaced();
  }

  /** The copy to send someone who just came in: its pieces, then the changes since. Call `since` as the pieces go out. */
  async current(): Promise<{ readonly pieces: readonly string[]; readonly since: readonly string[] }> {
    for (;;) {
      const copy = await this.made();
      // Even a cached read yields. The link could have closed or restarted before packing began.
      if (copy !== this.copy) continue;
      const packed: Packed = (this.packed ??= { pieces: piecesOf(copy, () => this.packed === packed), since: [] });
      const pieces = await packed.pieces.catch((err: unknown) => {
        if (this.packed !== packed) return null;
        this.packed = null;
        throw err;
      });
      // Otherwise too much changed while it was being packed, or the link closed.
      if (pieces && this.packed === packed) return { pieces, since: packed.since };
    }
  }

  edited(ids: Iterable<string>, waitMs = SETTLE_MS): void {
    if (!this.copy && !this.making) return;
    for (const id of ids) this.touched.add(id);
    this.timer ??= setTimeout(() => void this.follow(), waitMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private made(): Promise<PlayCopy> {
    if (!this.opened) return Promise.reject(new GuestsClosed());
    if (this.copy) return Promise.resolve(this.copy);
    return (this.making ??= this.make());
  }

  private async make(): Promise<PlayCopy> {
    const round = this.round;
    try {
      // Edits from here on are followed once it is made, whether or not this read has them already.
      this.touched.clear();
      const head = await this.port.head();
      if (round !== this.round) return await this.made();
      const making = makePlayCopy(head, this.view);
      let since = performance.now();
      for (let step = making.next(); ; step = making.next()) {
        if (step.done) {
          this.copy = step.value;
          return step.value;
        }
        if (performance.now() - since < TURN_MS) continue;
        await turn();
        if (round !== this.round) return await this.made();
        since = performance.now();
      }
    } finally {
      if (round === this.round) this.making = null;
    }
  }

  private updated(copy: PlayCopy, head: ModelState, ids: readonly string[]): ReturnType<typeof updatePlayCopy> {
    try {
      return updatePlayCopy(copy, head, ids);
    } catch (err) {
      console.error("[bim-sync] couldn't follow an edit in the guests' copy; making a new one", { err });
      return null;
    }
  }

  private async follow(): Promise<void> {
    this.timer = undefined;
    const { round, copy } = this;
    if (this.following || !copy) {
      // Nothing to follow yet, or still at the last ones: these wait their turn.
      if (this.touched.size > 0 && (this.following || this.making)) this.edited([]);
      return;
    }
    if (this.touched.size > CHANGE_IDS) return this.restart();
    this.following = true;
    const ids = [...this.touched];
    this.touched.clear();
    try {
      const head = await this.port.head();
      if (round !== this.round) return;
      const next = this.updated(copy, head, ids);
      if (!next) return this.restart();
      this.copy = next.copy;
      const { put, removed } = next.change;
      if (put.length === 0 && removed.length === 0) return;
      const text = message({ type: "play_change", revision: head.revision, put, removed });
      if (text.length > CHANGE_CHARS) return this.restart();
      if (this.packed && this.packed.since.push(text) > KEPT_CHANGES) this.packed = null;
      this.port.changed(text);
    } catch (err) {
      if (round !== this.round) return;
      console.error("[bim-sync] couldn't follow an edit in the guests' copy; trying again", { err });
      this.edited(ids, TRY_AGAIN_MS);
    } finally {
      this.following = false;
      if (this.touched.size > 0) this.edited([]);
    }
  }
}
