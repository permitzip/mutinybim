import * as THREE from "three";
import { lookFor } from "@permitzip/bim-kernel";
import { LOW_POLY_FRAMES, LOW_POLY_JOINTS, LOW_POLY_PIECES, LOW_POLY_TONES } from "./walk-low-poly.generated";

/**
 * The low-poly workers every walk has built in: two hand-made characters by
 * Quaternius (NOTICE), in a few colours. They need no file and no pictures, so
 * a computer whose graphics can't take a lifelike person draws one of them.
 */

export type LowPolyJoint = (typeof LOW_POLY_JOINTS)[number];
type Tone = (typeof LOW_POLY_TONES)[number];
interface Look {
  readonly name: string;
  readonly head: "manHead" | "womanHead";
  readonly tones: Partial<Record<Tone, number>>;
  /** How broad the trunk, the arms and the legs are, of what was drawn. Absent: as drawn. */
  readonly build?: { readonly trunk: number; readonly arms: number; readonly legs: number };
  /** Surfaces it goes without. */
  readonly without?: readonly Tone[];
}

const WORK = { stripe: 0xf2f4ee, shirt: 0xe9e7e0, hand: 0x3a3f45, trousers: 0x35435a, patch: 0x2a3649, boot: 0x8a5f38, sole: 0x2a2724, eye: 0x15181c } as const;
/** By the id someone chooses, or a figure's list names. */
export const LOW_POLY_LOOKS: Readonly<Record<string, Look>> = {
  "low-poly.woman": { name: "Low-poly woman", head: "womanHead", tones: { ...WORK, shirt: 0x5c7f8e, skin: 0xd3a07f, hair: 0x4a2f22 }, build: { trunk: 0.9, arms: 0.82, legs: 0.93 } },
  "low-poly.man": { name: "Low-poly man", head: "manHead", tones: { ...WORK, skin: 0xc58f6d, hair: 0x3a2a20 }, without: ["moustache"] },
  "low-poly.foreman": { name: "Low-poly man with a mustache", head: "manHead", tones: { ...WORK, shirt: 0x3f6186, trousers: 0x5b5344, patch: 0x494236, skin: 0x8f5d43, hair: 0x1f1916, moustache: 0x1f1916 } },
};
const IDS = Object.keys(LOW_POLY_LOOKS);
export const isLowPoly = (id: string): boolean => Object.hasOwn(LOW_POLY_LOOKS, id);
/** The one of them that is this person's, the same on every screen. */
export const lowPolyFor = (personId: string): string => lookFor(personId, IDS) ?? "low-poly.man";
/** These are in the wearer's own colour. */
const OWN: ReadonlySet<Tone> = new Set(["vest", "hat"]);

const bytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
function read(name: keyof typeof LOW_POLY_PIECES) {
  const { points, at, joints, weights, tones, faces } = LOW_POLY_PIECES[name];
  const whole = new DataView(bytes(at).buffer), corners = new DataView(bytes(faces).buffer);
  return {
    points, joints: bytes(joints), weights: bytes(weights), tones: bytes(tones),
    at: Float32Array.from({ length: points * 3 }, (_, i) => whole.getInt16(i * 2, true) / 10_000),
    faces: Uint16Array.from({ length: corners.byteLength / 2 }, (_, i) => corners.getUint16(i * 2, true)),
  };
}

export interface LowPolyShape {
  /** What is in colours of its own, and what is in the wearer's. */
  readonly fixed: THREE.BufferGeometry;
  readonly own: THREE.BufferGeometry;
}

/** One worker's surfaces, flat-shaded: whoever draws them lights each triangle by its own slope. */
export function makeLowPoly(id: string): LowPolyShape {
  const look = LOW_POLY_LOOKS[id];
  if (!look) throw new Error(`there is no low-poly worker ${id}`);
  const pieces = [read("body"), read(look.head)];
  const surface = (wanted: (tone: Tone) => boolean): THREE.BufferGeometry => {
    const at: number[] = [], colors: number[] = [], joints: number[] = [], weights: number[] = [], faces: number[] = [];
    const color = new THREE.Color();
    for (const piece of pieces) {
      const put = new Map<number, number>();
      for (let i = 0; i < piece.faces.length; i += 3) {
        const tone = LOW_POLY_TONES[piece.tones[piece.faces[i] ?? 0] ?? 0] ?? "vest";
        if (!wanted(tone) || look.without?.includes(tone)) continue;
        for (let c = 0; c < 3; c++) {
          const v = piece.faces[i + c] ?? 0;
          let k = put.get(v);
          if (k === undefined) {
            put.set(v, (k = at.length / 3));
            at.push(...piece.at.subarray(v * 3, v * 3 + 3));
            colors.push(...color.set(OWN.has(tone) ? 0xffffff : look.tones[tone] ?? 0xffffff).toArray());
            const first = piece.weights[v] ?? 255;
            joints.push(piece.joints[v * 2] ?? 0, piece.joints[v * 2 + 1] ?? 0, 0, 0);
            weights.push(first / 255, 1 - first / 255, 0, 0);
          }
          faces.push(k);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geometry.setAttribute("skinIndex", new THREE.Uint8BufferAttribute(joints, 4));
    geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
    geometry.setIndex(faces);
    geometry.computeVertexNormals();
    return geometry;
  };
  return { fixed: surface((tone) => !OWN.has(tone)), own: surface((tone) => OWN.has(tone)) };
}

/** What takes a point of this worker's surfaces into each joint's own frame, in the joints' order. */
export function lowPolyFrames(id: string): THREE.Matrix4[] {
  const build = LOW_POLY_LOOKS[id]?.build;
  return LOW_POLY_JOINTS.map((joint) => {
    const frame = new THREE.Matrix4().fromArray(LOW_POLY_FRAMES[joint]);
    const broad = !build || joint === "head" ? 1 : /Arm|Hand/.test(joint) ? build.arms : /Thigh|Shin/.test(joint) ? build.legs : /Foot/.test(joint) ? 1 : build.trunk;
    return frame.premultiply(new THREE.Matrix4().makeScale(broad, 1, broad));
  });
}

/** Which ways a foot can point its lowest at the ground: flat, up on its toes, back on its heel and over an edge. */
const DOWNWARD = [0.12, 0.5, 1.2, 3].flatMap((over) => Array.from({ length: 8 }, (_, i) => new THREE.Vector3(over * Math.sin((i * Math.PI) / 4), -1, over * Math.cos((i * Math.PI) / 4)).normalize()));

/** The points of a boot that touch the ground, in its foot's frame. Whichever way a foot turns, one of them is as good as the lowest of it. */
function soles(joint: "leftFoot" | "rightFoot"): readonly THREE.Vector3[] {
  const { at, joints, weights, points } = read("body"), into = new THREE.Matrix4().fromArray(LOW_POLY_FRAMES[joint]), foot = LOW_POLY_JOINTS.indexOf(joint);
  const all: THREE.Vector3[] = [];
  for (let v = 0; v < points; v++) if (joints[v * 2] === foot && weights[v] === 255) all.push(new THREE.Vector3().fromArray(at, v * 3).applyMatrix4(into));
  return [...new Set(DOWNWARD.map((way) => all.reduce((best, p) => (p.dot(way) > best.dot(way) ? p : best))))];
}
let known: readonly [left: readonly THREE.Vector3[], right: readonly THREE.Vector3[]] | null = null;
export const solePoints = () => (known ??= [soles("leftFoot"), soles("rightFoot")]);
