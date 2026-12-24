import type * as THREE from "three";
import type { Held } from "./walk-grip";

/** What a walker did in one frame, as whatever draws them reads it. */
export interface FigureStep {
  readonly seconds: number;
  /** Ground covered, metres. */
  readonly movedM: number;
  /** Radians, up is positive. */
  readonly pitch: number;
  /** Which way they look, radians round the upright, so a body can turn after its head. `root` already stands turned this way. Absent: they turn as one. */
  readonly yaw?: number;
  readonly eyeHeightM: number;
  readonly crouched: boolean;
  readonly airborne: boolean;
  /** At the wheel of something: their eyes are where a seated person's are. */
  readonly seated: boolean;
  /** 0 at rest, 1 with a hand out to what they are using. */
  readonly reach: number;
  /** What each hand holds, as the first-person hands take it. The same objects as long as they hold on. */
  readonly holds?: Held | null;
  /** How far off whoever sees them is. Absent: near. */
  readonly awayM?: number;
}

/** A walker's body. `root` stands at its feet and looks along -Z, as the walk camera does. */
export interface Figure {
  readonly root: THREE.Object3D;
  /** Its top while standing, metres. */
  readonly topM: number;
  step(step: FigureStep): void;
  dispose(): void;
}
