// SPDX-License-Identifier: Apache-2.0
import { walkMapStoreyAt, type ModelState, type Point3, type WalkMapFloor } from "@permitzip/bim-kernel";
import { sceneToPoint } from "./coords";
import type { GameWalkController } from "./game-walk";
import type { WalkTogether } from "./walk-together";

interface Position {
  readonly at: Point3;
  /** Fallback when the level is known but has no plan. */
  readonly level?: Pick<WalkMapFloor, "name" | "elevationMm">;
}

interface Pin extends Position {
  readonly connection: string;
  readonly name: string;
  readonly guest?: boolean;
  readonly floor: WalkMapFloor | null;
}

export interface WalkMapFrame extends Position {
  readonly plan: WalkMapFloor | null;
  /** Clockwise degrees from project north. */
  readonly heading: number;
  readonly others: readonly Pin[];
}

const samePlace = (a: Point3, b: Point3) => a.x === b.x && a.y === b.y && a.z === b.z;

/** Read after presence expires and before the rear camera moves away from the walker. */
export function followWalkMap(report: (frame: WalkMapFrame) => void) {
  let last: WalkMapFrame | undefined;
  let elapsed = Infinity;
  return (delta: number, model: ModelState | undefined, walk: GameWalkController, together: WalkTogether | null) => {
    elapsed += delta;
    if (elapsed < 1 / 20) return;
    elapsed = 0;
    const pose = walk.pose();
    if (!pose) return;
    const storey = (p: Point3) => model ? walkMapStoreyAt(model.elements, p.z) : null;
    const at = sceneToPoint(pose), heading = -pose.yaw * 180 / Math.PI;
    const here = storey(at);
    const plan = here?.plan ?? null;
    const level = here && !plan ? here : undefined;
    const others: Pin[] = [];
    for (const { connection, name, feet } of together?.others() ?? []) {
      const point = sceneToPoint(feet);
      const there = storey(point);
      others.push({ connection, name, at: point, floor: there?.plan ?? null,
        ...(there && !there.plan ? { level: there } : {}), ...(together?.isGuest(connection) ? { guest: true } : {}) });
    }
    if (last && last.plan === plan && last.level === level && last.heading === heading && samePlace(at, last.at) &&
        last.others.length === others.length && others.every((p, i) => {
          const was = last?.others[i];
          return was && was.connection === p.connection && was.name === p.name && was.guest === p.guest && was.floor === p.floor && was.level === p.level && samePlace(p.at, was.at);
        })) return;
    last = { plan, at, heading, others, ...(level ? { level } : {}) };
    report(last);
  };
}
