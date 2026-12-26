import * as THREE from "three";
import type { WalkInteraction } from "@permitzip/bim-sync";

/** What a walker did in one frame, as whatever draws them reads it. */
export interface FigureStep {
  readonly seconds: number;
  /** Ground covered, metres. */
  readonly movedM: number;
  /** Radians, up is positive. */
  readonly pitch: number;
  readonly eyeHeightM: number;
  readonly crouched: boolean;
  readonly airborne: boolean;
  /** At the wheel of something: their eyes are where a seated person's are. */
  readonly seated: boolean;
  /** 0 at rest, 1 with a hand out to what they are using. */
  readonly reach: number;
}

/** A walker's body. `root` stands at its feet and looks along -Z, as the walk camera does. */
export interface Figure {
  readonly root: THREE.Object3D;
  /** Its top while standing, metres. */
  readonly topM: number;
  step(step: FigureStep): void;
  dispose(): void;
}

/** A hand going out to what someone uses, and back. */
export class Reach {
  private elapsed = Infinity;
  private hold = 0;

  begin(kind: WalkInteraction["kind"]): void {
    this.elapsed = 0;
    this.hold = kind === "door" ? 0.6 : 0.32;
  }

  /** How far out it is now: 0 at rest, 1 at what they use. */
  step(seconds: number): number {
    this.elapsed += seconds;
    const { elapsed, hold } = this;
    return elapsed >= hold + 0.33 ? 0 : THREE.MathUtils.smoothstep(elapsed, 0, 0.26) * (1 - THREE.MathUtils.smoothstep(elapsed, hold, hold + 0.33));
  }
}
