/**
 * Steps left for questions that are only asked because something is damaged. How long those take grows with the corners, pieces, rooms, pads
 * and walls, in too many ways to limit one by one. So what they look at is counted here, in steps of very roughly 5 ns on a laptop.
 */
export interface Effort {
  left: number;
}
let effort: Effort | undefined;
const TOO_LONG = new Error("This takes too long to work out.");

/** Counts steps, if a limit is set. Throws once it is used up. */
export function tally(steps: number): void {
  if (effort && (effort.left -= steps) < 0) throw TOO_LONG;
}
/** True while steps are counted, for a price that takes some work itself. */
export const isCounting = (): boolean => effort !== undefined;
/** Whatever asked for that has to stop as a whole, so that no half answer is kept. */
export const isTooLong = (error: unknown): boolean => error === TOO_LONG;

/** What `read` gives, or `otherwise` once this effort is used up. From then on nothing is tried again. */
export function within<T>(limit: Effort, read: () => T, otherwise: () => T): T {
  if (limit.left < 0) return otherwise();
  const outer = effort;
  effort = limit;
  try {
    return read();
  } catch (error) {
    if (!isTooLong(error)) throw error;
  } finally {
    effort = outer;
  }
  return otherwise();
}
