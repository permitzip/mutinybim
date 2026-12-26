import type { DrivePose, ModelState, PartInstance } from "@permitzip/bim-kernel";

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

/**
 * Reads a part someone gets on to drive, in the model as it stands. A host
 * with an exact motion check gives the viewer one (`setDriveGuard`); this
 * package knows of none, and a walk without one drives as it always has. It
 * can only stop a part sooner.
 */
export type DriveGuard = (model: ModelState, partId: string) => DriveCheck | null;
