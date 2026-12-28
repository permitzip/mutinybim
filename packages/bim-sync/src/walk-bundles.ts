import type { Presence } from "./protocol";

/** With at most this many in the walk, each pose goes out the moment it comes. */
export const WALK_AT_ONCE = 8;
/** With more, everyone's poses go to a person together, this often. */
export const WALK_BUNDLE_MS = 40;
/** Someone further off than this is a few pixels high, so they are told of less often. */
export const WALK_NEAR_M = 60;
/** How often that is. Often enough that a machine at full speed is still eased along and never jumps (walk-drive.ts). */
export const WALK_FAR_MS = 500;

interface Pose {
  readonly x: number;
  readonly z: number;
  readonly data: string;
  /** It only says where they are, so a later one says all of it. */
  readonly plain: boolean;
  /** Counts everything said in this walk. */
  readonly nth: number;
}

/** Whether nothing in it is said only once: a door used, a spot pointed at, a word of a round, where something was left. */
function plain({ activity }: Presence): boolean {
  if (activity.kind !== "idle" || !activity.walk) return false;
  const { action, point, round, states, history, historyPage, historyRequest, climb } = activity.walk;
  // History is paged. A later pose cannot replace a page or a request, or the one null that lets go of a grip.
  if (history || historyPage || historyRequest || climb !== undefined) return false;
  return !action && !point && !round && (states ?? []).every((state) => state.drive !== undefined && state.value === 1);
}

/**
 * Poses of one walk on their way to the people in it. Sent one by one, N people cost N x N messages twelve times a
 * second, and it is the number of them that stops a server, well before what they weigh. Together it is one for each
 * person each time, with the newest pose of everyone near and now and then of everyone else. What is said only once
 * always goes out, in order.
 */
export class WalkBundles {
  private nth = 0;
  private readonly newest = new Map<string, Pose>();
  private readonly once: { readonly from: string; readonly pose: Pose }[] = [];
  private readonly told = new Map<string, { nth: number; farNth: number; farAt: number }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** When it goes off. */
  private due = Infinity;

  constructor(private readonly send: (to: string, data: string) => void, private readonly now: () => number = Date.now) {}

  /** `data`: the message about this person as it goes out, whole. */
  add(from: string, presence: Presence, data: string): void {
    const { activity } = presence;
    if (activity.kind !== "idle" || !activity.walk) return;
    const { x, z } = activity.walk;
    const pose = { x, z, data, plain: plain(presence), nth: ++this.nth };
    this.newest.set(from, pose);
    if (!pose.plain) this.once.push({ from, pose });
    this.wait(WALK_BUNDLE_MS);
  }

  private wait(ms: number): void {
    const due = this.now() + ms;
    if (due >= this.due) return;
    this.close();
    this.due = due;
    this.timer = setTimeout(() => this.flush(), ms);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** Someone is in the walk and reads bundles. */
  reader(id: string): void {
    if (!this.told.has(id)) this.told.set(id, { nth: this.nth, farNth: this.nth, farAt: 0 });
  }

  leave(id: string): void {
    this.newest.delete(id);
    this.told.delete(id);
    // What they said once still goes out before the word that they left does.
    if (this.once.some(({ from }) => from === id)) this.flush();
  }

  flush(): void {
    this.close();
    const now = this.now();
    const once = this.once.splice(0);
    for (const [to, told] of this.told) {
      const here = this.newest.get(to);
      const far = now - told.farAt >= WALK_FAR_MS;
      const parts: string[] = [];
      for (const { from, pose } of once) if (from !== to) parts.push(pose.data);
      for (const [from, pose] of this.newest) {
        if (from === to || !pose.plain || pose.nth <= (far ? told.farNth : told.nth)) continue;
        if (far || !here || Math.hypot(pose.x - here.x, pose.z - here.z) <= WALK_NEAR_M) parts.push(pose.data);
      }
      told.nth = this.nth;
      if (far) {
        told.farNth = this.nth;
        // Not everyone at the same moment.
        told.farAt = told.farAt === 0 ? now - Math.floor(Math.random() * WALK_FAR_MS) : now;
      }
      if (parts.length > 0) this.send(to, `{"type":"presence_many","people":[${parts.join(",")}]}`);
    }
    // Only a pose somebody is still owed needs another round.
    if ([...this.told.values()].some(({ farNth }) => farNth < this.nth)) this.wait(WALK_FAR_MS);
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.due = Infinity;
  }
}
