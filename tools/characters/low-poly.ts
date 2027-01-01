/**
 * The low-poly workers a walk has built in, from two of Quaternius' hand-made
 * characters. Their many bones become the few joints of the person a walk
 * moves (walk-person.ts), and what is left is written down as a small table.
 *
 *   node --import tsx tools/characters/low-poly.ts <folder with man.glb and woman.glb>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { argv, stdout } from "node:process";
import { pathToFileURL } from "node:url";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const OUT = "packages/bim-viewer-3d/src/walk-low-poly.generated.ts";
/** What was downloaded. Another file under the same name is not theirs. */
const SHA384 = {
  man: "f4250d2088e744421c4e38377476ca801add287d983cbd0219d0ecdd83e33940e1e685c8e907841ca0a4ca43424c2102",
  woman: "12701359583739f61914666af53bae4f2afea3272c7bbd8885688cc67b53eedf2b264664cb9cf013eb429643d52bf127",
} as const;
/** Metres to one of the files' units, so the eyes come to where a walker's are. */
const METRES = 97;

export const JOINTS = ["pelvis", "torso", "head", "leftUpperArm", "leftForeArm", "leftHand", "leftThigh", "leftShin", "leftFoot", "rightUpperArm", "rightForeArm", "rightHand", "rightThigh", "rightShin", "rightFoot"] as const;
type Joint = (typeof JOINTS)[number];
/** What a surface is, for a look to say its colour. */
export const TONES = ["vest", "hat", "stripe", "shirt", "skin", "hand", "trousers", "patch", "boot", "sole", "hair", "eye", "moustache"] as const;
type Tone = (typeof TONES)[number];

function jointOf(bone: string): Joint {
  const side = /[LR]$/.exec(bone)?.[0] === "L" ? "left" : "right";
  if (bone === "Head") return "head";
  if (/^(Abdomen|Torso|Chest|Neck|Shoulder)/.test(bone)) return "torso";
  if (bone.startsWith("UpperArm")) return `${side}UpperArm`;
  if (bone.startsWith("LowerArm")) return `${side}ForeArm`;
  if (/^(Wrist|Index|Middle|Ring|Pinky|Thumb)/.test(bone)) return `${side}Hand`;
  if (bone.startsWith("UpperLeg")) return `${side}Thigh`;
  if (bone.startsWith("LowerLeg")) return `${side}Shin`;
  if (/^(Foot|PT)/.test(bone)) return `${side}Foot`;
  return "pelvis";
}

function toneOf(mesh: string, material: string): Tone {
  if (mesh.includes("Head")) return material === "Worker_Yellow" ? "hat" : material === "Skin" ? "skin" : material === "Moustache" ? "moustache" : /^(Eye|Brown)$/.test(material) ? "eye" : "hair";
  if (mesh.includes("Feet")) return material === "Black" ? "sole" : "boot";
  if (mesh.includes("Legs")) return material === "Brown2" ? "patch" : "trousers";
  return material === "Worker_Vest" ? "vest" : material === "Worker_Yellow" ? "stripe" : material === "Skin" ? "skin" : "shirt";
}

/** From the file's x left, -y front, z up to a walker's x right, y up, -z front. */
const TO_WALKER = new THREE.Matrix4().set(-METRES, 0, 0, 0, 0, 0, METRES, 0, 0, METRES, 0, 0, 0, 0, 0, 1);

interface Corner { readonly at: THREE.Vector3; readonly joints: readonly (readonly [Joint, number])[]; readonly tone: Tone; readonly head: boolean }
interface Model { readonly corners: readonly Corner[]; readonly bone: (name: string) => THREE.Vector3 }

async function read(file: string, digest: string): Promise<Model> {
  const bytes = readFileSync(file);
  const is = createHash("sha384").update(bytes).digest("hex");
  if (is !== digest) throw new Error(`${file} isn't the file this was made for: sha384 ${is}`);
  const { scene, animations } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, "");
  const skins: THREE.SkinnedMesh[] = [];
  scene.traverse((o) => { if (o instanceof THREE.SkinnedMesh) skins.push(o); });
  const [any] = skins;
  if (!any) throw new Error(`${file} has no skin`);
  const { bones, boneInverses } = any.skeleton;
  const bind = new Map(bones.map((b, i) => [b.name, (boneInverses[i] ?? new THREE.Matrix4()).clone().invert()]));
  // Fingers are half closed: between how the character stands and how it runs.
  const mixer = new THREE.AnimationMixer(scene);
  const posed = (name: string) => {
    const clip = animations.find((a) => a.name.endsWith(`|${name}`));
    if (!clip) throw new Error(`${file} has no ${name}`);
    mixer.stopAllAction();
    mixer.clipAction(clip).play();
    mixer.setTime(0);
    return bones.map((b) => b.quaternion.clone());
  };
  const closed = posed("Run"), open = posed("Idle_Neutral");
  bones.forEach((b, i) => b.quaternion.slerpQuaternions(open[i] ?? b.quaternion, closed[i] ?? b.quaternion, 0.5));
  scene.updateMatrixWorld(true);
  const curl = new Map(bones.map((b) => {
    const wrist = bones.find((w) => w.name === `Wrist${b.name.at(-1)}`), at = wrist && bind.get(wrist.name), own = bind.get(b.name);
    if (!wrist || !at || !own || jointOf(b.name).slice(-4) !== "Hand") return [b.name, new THREE.Matrix4()];
    return [b.name, at.clone().multiply(wrist.matrixWorld.clone().invert()).multiply(b.matrixWorld).multiply(own.clone().invert())];
  }));
  const corners = skins.flatMap((skin) => {
    const { geometry, material } = skin, position = geometry.getAttribute("position"), index = geometry.getAttribute("skinIndex"), weight = geometry.getAttribute("skinWeight"), order = geometry.index;
    if (!order || Array.isArray(material)) throw new Error(`${skin.name} isn't as expected`);
    const tone = toneOf(skin.parent?.name ?? skin.name, material.name);
    return Array.from({ length: order.count }, (_, i): Corner => {
      const v = order.getX(i), at = new THREE.Vector3(), joints = new Map<Joint, number>();
      for (let c = 0; c < 4; c++) {
        const w = weight.getComponent(v, c), bone = bones[index.getComponent(v, c)]?.name ?? "";
        if (!w) continue;
        at.addScaledVector(new THREE.Vector3().fromBufferAttribute(position, v).applyMatrix4(curl.get(bone) ?? new THREE.Matrix4()), w);
        joints.set(jointOf(bone), (joints.get(jointOf(bone)) ?? 0) + w);
      }
      const most = [...joints].sort((a, b) => b[1] - a[1]).slice(0, 2), all = most.reduce((n, [, w]) => n + w, 0);
      const hand = tone === "skin" && (most[0]?.[0].endsWith("Hand") ?? false);
      return { at: at.applyMatrix4(TO_WALKER), joints: booted(most.map(([j, w]) => [j, w / all] as const), at.y), tone: hand ? "hand" : tone, head: /Head/.test(skin.name) };
    });
  });
  return { corners, bone: (name) => new THREE.Vector3().setFromMatrixPosition(bind.get(name) ?? new THREE.Matrix4()).applyMatrix4(TO_WALKER) };
}

/** Where the walk's person has its joints, metres (walk-person.ts). */
export const RIG = { shoulder: { x: 0.172, y: 0.45 }, upperArm: 0.225, foreArm: 0.245, thigh: 0.43, shin: 0.42, legOut: 0.105, head: 0.615, ankle: 0.08 } as const;

/** What takes a point of the file into each joint's own frame, its limb hanging down -y. */
function frames({ bone }: Model): Record<Joint, THREE.Matrix4> {
  const DOWN = new THREE.Vector3(0, -1, 0);
  const into = (at: THREE.Vector3, turn: THREE.Quaternion, scale: readonly [number, number, number]) => new THREE.Matrix4().makeScale(...scale).multiply(new THREE.Matrix4().makeRotationFromQuaternion(turn)).multiply(new THREE.Matrix4().makeTranslation(-at.x, -at.y, -at.z));
  const none = new THREE.Quaternion();
  const hips = bone("UpperLegL").add(bone("UpperLegR")).multiplyScalar(0.5);
  const shoulder = bone("UpperArmR"), up = RIG.shoulder.y / (shoulder.y - hips.y), wide = RIG.shoulder.x / shoulder.x;
  const out = {
    pelvis: into(hips, none, [RIG.legOut / bone("UpperLegR").x, 1, 1]),
    torso: into(hips, none, [wide, up, 1]),
    head: into(bone("Head"), none, [1, 1, 1]),
  } as Record<Joint, THREE.Matrix4>;
  for (const [side, s, x] of [["left", "L", -1], ["right", "R", 1]] as const) {
    const [a, b, c, h, k] = [bone(`UpperArm${s}`), bone(`LowerArm${s}`), bone(`Wrist${s}`), bone(`UpperLeg${s}`), bone(`LowerLeg${s}`)] as const;
    const ankle = new THREE.Vector3(h.x, RIG.ankle, bone(`Foot${s}`).z * 0.35 + k.z * 0.65);
    const hang = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (-x * Math.PI) / 2);
    const limb = (from: THREE.Vector3, to: THREE.Vector3, first: THREE.Quaternion, length: number, thick: number) => {
      const way = to.clone().sub(from), far = way.length();
      return into(from, new THREE.Quaternion().setFromUnitVectors(way.normalize().applyQuaternion(first), DOWN).multiply(first), [thick, length / far, thick]);
    };
    out[`${side}UpperArm`] = limb(a, b, hang, RIG.upperArm, 0.98);
    out[`${side}ForeArm`] = limb(b, c, hang, RIG.foreArm, 0.98);
    out[`${side}Hand`] = into(c, hang, [0.9, 0.9, 0.9]);
    out[`${side}Thigh`] = limb(h, k, none, RIG.thigh, 1);
    out[`${side}Shin`] = limb(k, ankle, none, RIG.shin, 1);
    out[`${side}Foot`] = into(ankle, none, [1, 1, 1]);
  }
  return out;
}

/** A boot is stiff to the ankle: its heel as drawn bends with the leg, and goes through the floor as the foot rolls over. */
function booted(joints: Corner["joints"], up: number): Corner["joints"] {
  const shin = joints.find(([j]) => j.endsWith("Shin")), foot = joints.find(([j]) => j.endsWith("Foot"));
  if (!shin || !foot) return joints;
  const stiff = Math.max(foot[1], Math.min(1, Math.max(0, (RIG.ankle + 0.02 - up) / 0.05)));
  return stiff < 1 ? ([[foot[0], stiff], [shin[0], 1 - stiff]] as const).toSorted((a, b) => b[1] - a[1]) : [[foot[0], 1]];
}

const base64 = (of: Int16Array | Uint16Array | Uint8Array) => Buffer.from(of.buffer, of.byteOffset, of.byteLength).toString("base64");
/** Tenths of a millimetre. */
const FINE = 10_000;

/** Its points once each, in whole numbers. */
function packed(corners: readonly Corner[]) {
  const at: number[] = [], joints: number[] = [], weights: number[] = [], tones: number[] = [], order: number[] = [], seen = new Map<string, number>();
  for (const { at: p, joints: [[a, w], [b] = [a, 0]], tone } of corners as readonly (Corner & { joints: readonly [readonly [Joint, number], (readonly [Joint, number])?] })[]) {
    const now = [...p.toArray().map((v) => Math.round(v * FINE)), JOINTS.indexOf(a), JOINTS.indexOf(b), Math.round(w * 255), TONES.indexOf(tone)], key = now.join();
    let i = seen.get(key);
    if (i === undefined) {
      seen.set(key, (i = seen.size));
      at.push(...now.slice(0, 3)); joints.push(...now.slice(3, 5)); weights.push(now[5] ?? 0); tones.push(now[6] ?? 0);
    }
    order.push(i);
  }
  const faces: number[] = [];
  for (let i = 0; i < order.length; i += 3) { const f = order.slice(i, i + 3); if (new Set(f).size === 3) faces.push(...f); }
  return { points: seen.size, triangles: faces.length / 3, at: base64(Int16Array.from(at)), joints: base64(Uint8Array.from(joints)), weights: base64(Uint8Array.from(weights)), tones: base64(Uint8Array.from(tones)), faces: base64(Uint16Array.from(faces)) };
}

/** The table as a source file. */
export async function lowPolyPeople(folder: string): Promise<string> {
  const [man, woman] = await Promise.all([read(join(folder, "man.glb"), SHA384.man), read(join(folder, "woman.glb"), SHA384.woman)]);
  const into = frames(man);
  const pieces = { body: packed(man.corners.filter((c) => !c.head)), manHead: packed(man.corners.filter((c) => c.head)), womanHead: packed(woman.corners.filter((c) => c.head)) };
  const rows = JOINTS.map((j) => `  ${j}: [${into[j].toArray().map((v) => +v.toFixed(5)).join(", ")}],`).join("\n");
  return `// Made by tools/characters/low-poly.ts from two characters by Quaternius (NOTICE). Change that, not this.
/** The joints its points follow. */
export const LOW_POLY_JOINTS = ${JSON.stringify(JOINTS)} as const;
/** What each surface is. */
export const LOW_POLY_TONES = ${JSON.stringify(TONES)} as const;
/** What takes a point into each joint's own frame: columns, metres. */
export const LOW_POLY_FRAMES: Readonly<Record<(typeof LOW_POLY_JOINTS)[number], readonly number[]>> = {
${rows}
};
/** Points in tenths of a millimetre, the two joints each follows and how much the first, its surface, and the triangles. Base64 of little-endian numbers. */
export const LOW_POLY_PIECES = ${JSON.stringify(pieces, null, 2)} as const;
`;
}

if (import.meta.url === pathToFileURL(argv[1] ?? "").href) void lowPolyPeople(argv[2] ?? "").then((text) => { writeFileSync(OUT, text); stdout.write(`${OUT} ${(text.length / 1000).toFixed(0)} kB\n`); });
