/**
 * The captured movement of the low-poly workers in a walk, who have a few
 * joints of their own. What a figure's bones do is worked out for those joints
 * and written down as a small table.
 *
 *   node --import tsx tools/characters/person.ts <figure.mbskin>
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { argv, stdout } from "node:process";
import { pathToFileURL } from "node:url";
import * as THREE from "three";
import { readSkinFile, type SkinFile } from "@permitzip/bim-kernel";
import { bonesAt, drawnBy, type Placed, type Point } from "./clear";

const OUT = "packages/bim-viewer-3d/src/walk-person-moves.generated.ts";
/** Which movements, and how many positions of each are enough. */
const MOVES = [["still", "Idle", 8], ["walk", "Walk", 16], ["run", "Jog", 16], ["sprint", "Sprint", 16], ["crouch", "Crouch", 6]] as const;
/** The person's own legs, millimetres (walk-person.ts). Steps are as much shorter or longer as they are. */
const THIGH_MM = 430, SHIN_MM = 420, LEG_MM = THIGH_MM + SHIN_MM, LEG_OUT_MM = 105;

const X = new THREE.Vector3(1, 0, 0);
const V = (p: Point) => new THREE.Vector3(-p[1], p[2], -p[0]);
/** From the file's x forward, y left, z up to a walker's x right, y up, z back. */
const TO_WALKER = new THREE.Matrix4().set(0, -1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 0, 0, 0, 0, 1);
const FROM_WALKER = TO_WALKER.clone().transpose();
const Q = ({ turn: t }: Placed) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().set(t[0], t[1], t[2], 0, t[3], t[4], t[5], 0, t[6], t[7], t[8], 0, 0, 0, 0, 1).premultiply(TO_WALKER).multiply(FROM_WALKER));
/** The turn that has a bone's length, -y, along `down` and its hinge, x, as near `hinge` as that leaves. */
function hanging(down: THREE.Vector3, hinge: THREE.Vector3): THREE.Quaternion {
  const y = down.clone().normalize().negate(), x = hinge.clone().addScaledVector(y, -hinge.dot(y)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
}

/** The table as a source file. */
export function personMoves({ info }: SkinFile): string {
  const bone = (name: string) => { const at = info.bones.findIndex((b) => b.name === name); if (at < 0) throw new Error(`The figure has no bone ${name}.`); return at; };
  const PELVIS = bone("Bip01_Pelvis");
  const SIDES = ["L", "R"].map((s) => {
    const of = (part: string) => bone(`Bip01_${s}_${part}`);
    return { shoulder: of("UpperArm"), elbow: of("Forearm"), wrist: of("Hand"), hip: of("Thigh"), knee: of("Calf"), ankle: of("Foot") };
  });
  type Limb = readonly [upper: number, lower: number, end: number, bends: 1 | -1];
  const limbs = SIDES.map((s): readonly [Limb, Limb] => [[s.shoulder, s.elbow, s.wrist, 1], [s.hip, s.knee, s.ankle, -1]]);

  const drawn = drawnBy(info);
  const rest = bonesAt(info, new Map(), 0, [0, 0, 0]);
  const poses = MOVES.map(([when, name, count]) => {
    const m = info.moves?.findIndex((move) => move.name === name) ?? -1, move = info.moves?.[m];
    if (!move) throw new Error(`The figure has no movement ${name}.`);
    const all = move.shift.length / 3;
    return { when, count, move, at: Array.from({ length: all }, (_, i) => { const { turns, shift } = drawn(m, i, 1); return bonesAt(info, turns, move.center, shift); }) };
  });
  const place = (pose: readonly Placed[], i: number) => { const p = pose[i]; if (!p) throw new Error("no bone"); return p; };
  const spot = (pose: readonly Placed[], i: number) => V(place(pose, i).at);
  const between = (a: THREE.Vector3, b: THREE.Vector3) => new THREE.Vector3().subVectors(b, a);
  const middle = (pose: readonly Placed[], a: number, b: number) => spot(pose, a).add(spot(pose, b)).multiplyScalar(0.5);
  const [L, R] = SIDES as [typeof SIDES[0] & object, typeof SIDES[0] & object];

  /** What an elbow or a knee turns about, in its upper bone's own frame: where it is bent most, that shows best. */
  const hinges = limbs.map((pair) => pair.map(([upper, lower, end, bends]) => {
    const sum = new THREE.Vector3();
    for (const { at } of poses) for (const pose of at) {
      const [a, b] = [between(spot(pose, upper), spot(pose, lower)), between(spot(pose, lower), spot(pose, end))];
      sum.add(a.cross(b).multiplyScalar(bends).applyQuaternion(Q(place(pose, upper)).invert()));
    }
    return sum.normalize();
  }));

  /** The frame of the chest: up from between the hips to between the shoulders, and across the shoulders. */
  function chest(pose: readonly Placed[]): THREE.Quaternion {
    const up = between(middle(pose, L.hip, R.hip), middle(pose, L.shoulder, R.shoulder)), across = between(spot(pose, L.shoulder), spot(pose, R.shoulder));
    return hanging(up.negate(), across);
  }
  const uprightChest = chest(rest).invert();
  const standing = middle(rest, L.hip, R.hip), leg = standing.y - spot(rest, L.ankle).y, size = LEG_MM / leg;

  const names: string[] = ["x", "y", "z", ...["hips", "torso"].flatMap((j) => [`${j}X`, `${j}Y`, `${j}Z`]), ...["left", "right"].flatMap((s) => [`${s}ArmX`, `${s}ArmY`, `${s}ArmZ`, `${s}Elbow`, `${s}LegX`, `${s}LegY`, `${s}LegZ`, `${s}Knee`, `${s}FootX`, `${s}FootY`, `${s}FootZ`])];
  const euler = new THREE.Euler();
  const degrees = (q: THREE.Quaternion) => { euler.setFromQuaternion(q); return [euler.x, euler.y, euler.z].map(THREE.MathUtils.radToDeg); };

  /** `stands`: both soles lie flat on the floor, which bones an ankle's height off it only nearly do. */
  function values(pose: readonly Placed[], stands: boolean): number[] {
    const moved = between(standing, middle(pose, L.hip, R.hip)).multiplyScalar(size);
    // Feet apart take the hips down as far as straight legs still reach.
    if (stands) moved.y = Math.min(...[L, R].map(({ ankle }, s) => {
      const { x, z } = between(standing, spot(pose, ankle)).multiplyScalar(size).sub(moved).sub(new THREE.Vector3(s === 0 ? -LEG_OUT_MM : LEG_OUT_MM, 0, 0));
      return Math.sqrt((LEG_MM * 0.998) ** 2 - x * x - z * z) - LEG_MM;
    }));
    const hips = Q(place(pose, PELVIS)), torso = hips.clone().invert().multiply(chest(pose).multiply(uprightChest));
    const out = [moved.x, moved.y, moved.z, ...degrees(hips), ...degrees(torso)];
    const above = [hips.clone().multiply(torso), hips];
    limbs.forEach((pair, s) => pair.forEach(([upper, lower, end, bends], k) => {
      const hinge = (hinges[s]?.[k] ?? X).clone().applyQuaternion(Q(place(pose, upper)));
      const said = (first: THREE.Quaternion, bend: number) => out.push(...degrees((above[k] ?? hips).clone().invert().multiply(first)), THREE.MathUtils.radToDeg(bend));
      if (k === 0) {
        const [a, b] = [between(spot(pose, upper), spot(pose, lower)), between(spot(pose, lower), spot(pose, end))];
        const first = hanging(a, hinge);
        b.applyQuaternion(first.clone().invert());
        said(first, Math.max(0, bends * Math.atan2(-b.z, -b.y)) * bends);
        return;
      }
      // A leg goes to where the ankle is, so both feet stand on one floor though its thigh and shin are of other lengths.
      const ankle = between(standing, spot(pose, end)).multiplyScalar(size);
      if (stands) ankle.y = -LEG_MM;
      const way = ankle.sub(moved).sub(new THREE.Vector3(s === 0 ? -LEG_OUT_MM : LEG_OUT_MM, 0, 0).applyQuaternion(hips));
      const far = Math.min(way.length(), LEG_MM * 0.9995), corner = (near: number, other: number, across: number) => Math.acos(THREE.MathUtils.clamp((near * near + other * other - across * across) / (2 * near * other), -1, 1));
      const first = hanging(way, hinge).multiply(new THREE.Quaternion().setFromAxisAngle(X, corner(THIGH_MM, far, SHIN_MM)));
      const bend = corner(THIGH_MM, SHIN_MM, far) - Math.PI;
      said(first, bend);
      const shin = first.multiply(new THREE.Quaternion().setFromAxisAngle(X, bend));
      const foot = Q(place(pose, end));
      if (stands) foot.set(0, foot.y, 0, foot.w).normalize();
      out.push(...degrees(shin.invert().multiply(foot)));
    }));
    return out;
  }

  const round = (v: number) => Math.round(v * 10) / 10 + 0;
  const moves = poses.map(({ when, count, move, at }) => {
    const all = at.map((pose) => values(pose, when === "still"));
    // Positions between two of the file's own, evenly round.
    const some = Array.from({ length: count }, (_, i) => {
      const u = (i / count) * all.length, k = Math.floor(u);
      return names.map((_, n) => { const [a, b] = [all[k % all.length]?.[n] ?? 0, all[(k + 1) % all.length]?.[n] ?? 0]; return round(a + (b - a) * (u - k)); });
    });
    return `  { when: "${when}", seconds: ${move.seconds},${move.travelMm > 0 ? ` strideMm: ${Math.round(move.travelMm * size)},` : ""} poses: [\n${some.map((p) => `    [${p.join(", ")}],`).join("\n")}\n  ] },`;
  });
  return `// Generated by tools/characters/person.ts. Do not edit it by hand.
// Movement from the Microsoft Rocketbox Avatar Library, Copyright (c) 2020 Microsoft, under the MIT license (see NOTICE).

/** What each number of a pose is: millimetres from where the hips stand, and degrees about each axis of a joint. */
export const PERSON_JOINTS = [${names.map((n) => `"${n}"`).join(", ")}] as const;

export const PERSON_MOVES = [
${moves.join("\n")}
] as const;
`;
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  const [file] = argv.slice(2);
  if (!file) throw new Error("Say which figure: person.ts <figure.mbskin>");
  const read = readSkinFile(`sha384:${path.basename(file, ".mbskin")}`, new Uint8Array(readFileSync(file)));
  if (typeof read === "string") throw new Error(read);
  writeFileSync(OUT, personMoves(read));
  stdout.write(`${OUT} is written\n`);
}
