import type { BimElement, DrivePose, ModelState, PartInstance } from "@permitzip/bim-kernel";

/** What a driven part would go into, found before it does. `share` of the way there is free of it. */
export interface DriveStop {
  readonly obstacleId: string;
  /** The piece of it that meets the obstacle. */
  readonly piece: string;
  readonly share: number;
}

/** Null says nothing: neither clear nor in the way. The walk's own look around still counts. */
export interface DriveCheck {
  step(from: DrivePose, to: DrivePose, values: PartInstance["values"], upMm: number, nearIds: Iterable<string>): DriveStop | null;
}

/** What to tell a driver they met: its mark, else what kind of thing it is. Never its id, which means nothing to them. */
export function metName(element: BimElement | undefined): string {
  if (!element) return "something";
  if ("mark" in element && typeof element.mark === "string" && element.mark.trim()) return element.mark;
  const words = element.kind === "slab" ? "floor slab" : element.kind.replaceAll("_", " ");
  return `${/^[aeiou]/.test(words) ? "an" : "a"} ${words}`;
}

/**
 * Reads a part someone gets on to drive, in the model as it stands. A host
 * with an exact motion check gives the viewer one (`setDriveGuard`); this
 * package knows of none, and a walk without one drives as it always has. It
 * can only stop a part sooner.
 */
export type DriveGuard = (model: ModelState, partId: string) => DriveCheck | null;
