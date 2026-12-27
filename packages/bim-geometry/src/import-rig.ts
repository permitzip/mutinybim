// SPDX-License-Identifier: Apache-2.0
import { decodeDataUri, det3, mul, openGltf, placedNodes, type GltfDoc, type GltfFile, type GltfPrimitive, type Mat } from "./gltf-file";
import { ImportBodyError } from "./import-limits";
import type { Vec3Tuple } from "./program";

/**
 * A surface that bends, from another program: the triangles of a glTF 2.0
 * file that follow its bones, with their colors and pictures. It comes in as
 * the file stands when it's opened, in millimetres, z up and facing +x, the
 * part's own frame. Movement, cameras, lights and anything the file holds
 * for its own program are left out, and `notes` says so.
 */
export const RIG_LIMITS = {
  /** Both are drawn again for everyone who wears it, so they are far less than a still body may have. */
  vertices: 120_000,
  triangles: 80_000,
  bones: 256,
  materials: 32,
  pictures: 4,
} as const;
/** Bones one point may follow, as drawn. A file with more keeps the strongest. */
export const BONES_EACH = 4;

export interface RigBone {
  readonly name: string;
  /** The bone it hangs from, by its place in the list. -1: none. Always before it. */
  readonly parent: number;
  /** Where it turns, millimetres. */
  readonly at: Vec3Tuple;
}

export interface RigPicture {
  readonly type: "image/png" | "image/jpeg";
  readonly bytes: Uint8Array;
}

export interface RigMaterial {
  readonly name: string;
  /** `#rrggbb`, over any picture. */
  readonly color: string;
  readonly metalness: number;
  readonly roughness: number;
  readonly bothSides: boolean;
  /** The picture its colors are in, by its place in the list. */
  readonly picture?: number;
}

export interface RiggedBody {
  readonly bones: readonly RigBone[];
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** Two for a point: across, and up from the picture's lower edge. */
  readonly uvs: Float32Array;
  /** `BONES_EACH` for a point, strongest first; the weights of a point add up to 1. */
  readonly boneIndex: Uint16Array;
  readonly boneWeight: Float32Array;
  readonly indices: Uint32Array;
  /** Which triangles wear which material: `from` and `count` are indices. */
  readonly pieces: readonly { readonly material: number; readonly from: number; readonly count: number }[];
  readonly materials: readonly RigMaterial[];
  readonly pictures: readonly RigPicture[];
  /** What the file held that didn't come in, in words. */
  readonly notes: readonly string[];
}

const share = (v: unknown, or: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : or);
/** glTF colors are light, not screen, values. */
const hex = (v: unknown): string => {
  const c = share(v, 1);
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0");
};
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The file's axes (y up, facing +z) to the part's (z up, facing +x). */
const turned = (x: number, y: number, z: number): Vec3Tuple => [z, x, y];

function pictureType(bytes: Uint8Array): RigPicture["type"] | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? "image/jpeg" : null;
}

/** The materials in use and the pictures they need, each once. */
function materialsOf({ doc, bytes }: GltfFile, used: readonly number[]): { materials: RigMaterial[]; pictures: RigPicture[] } {
  const pictures: RigPicture[] = [];
  const known = new Map<number, number>();
  const picture = (texture: { index: number; texCoord?: number } | undefined, what: string): number | undefined => {
    if (!texture) return undefined;
    if ((texture.texCoord ?? 0) !== 0) throw new ImportBodyError(`${what} uses a second set of picture coordinates. Export it with one`);
    const source = doc.textures?.[texture.index]?.source;
    const image = source === undefined ? undefined : doc.images?.[source];
    if (source === undefined || !image) throw new ImportBodyError(`${what} names a picture that isn't in the file`);
    const had = known.get(source);
    if (had !== undefined) return had;
    if (image.bufferView === undefined && !image.uri?.startsWith("data:")) throw new ImportBodyError(`${what} names a picture outside the file. Export it as .glb with its pictures inside`);
    const data = image.bufferView === undefined ? decodeDataUri(image.uri ?? "") : bytes(image.bufferView, "picture");
    const type = pictureType(data);
    if (!type) throw new ImportBodyError(`${what} has a picture that isn't PNG or JPEG. Export it as one of those`);
    if (pictures.length >= RIG_LIMITS.pictures) throw new ImportBodyError(`The file uses more than ${RIG_LIMITS.pictures} pictures. Join them into fewer in the program it came from`);
    known.set(source, pictures.length);
    pictures.push({ type, bytes: data.slice() });
    return pictures.length - 1;
  };
  const materials = used.map((index): RigMaterial => {
    const m = index < 0 ? undefined : doc.materials?.[index];
    if (index >= 0 && !m) throw new ImportBodyError(`The file names material ${index}, which isn't there`);
    const name = typeof m?.name === "string" && m.name.trim() !== "" ? m.name.trim().slice(0, 80) : `Material ${index + 1}`;
    const { baseColorFactor = [], baseColorTexture, metallicFactor, roughnessFactor } = m?.pbrMetallicRoughness ?? {};
    const of = picture(baseColorTexture, name);
    return {
      name, color: `#${hex(baseColorFactor[0])}${hex(baseColorFactor[1])}${hex(baseColorFactor[2])}`,
      metalness: share(metallicFactor, 1), roughness: share(roughnessFactor, 1), bothSides: m?.doubleSided === true,
      ...(of !== undefined ? { picture: of } : {}),
    };
  });
  return { materials, pictures };
}

interface Bones {
  readonly bones: RigBone[];
  /** For each of the file's skins: what a point beside each of its joints is moved by, and which bone that is. */
  readonly skins: readonly { readonly bone: number; readonly move: Mat }[][];
}

/** Every node some skin follows, and where the file stands them. */
function bonesOf({ doc, read }: GltfFile, nodes: ReturnType<typeof placedNodes>, mm: number): Bones {
  const wanted = new Set((doc.skins ?? []).flatMap((s) => s.joints));
  if (wanted.size === 0) throw new ImportBodyError("The file has no bones, so nothing in it can bend. Bring it in as a still body, or export it with its skeleton");
  if (wanted.size > RIG_LIMITS.bones) throw new ImportBodyError(`The file has ${count(wanted.size, "bone")}; at most ${RIG_LIMITS.bones}`);
  const place = new Map<number, number>();
  const parents = new Map(nodes.map((n) => [n.index, n.parent]));
  const at = new Map(nodes.map((n) => [n.index, n.at]));
  const bones = nodes.filter((n) => wanted.has(n.index)).map(({ index, node, at: m }, i): RigBone => {
    let above = parents.get(index) ?? -1;
    while (above !== -1 && !place.has(above)) above = parents.get(above) ?? -1;
    place.set(index, i);
    const spot = turned((m[12] ?? 0) * mm, (m[13] ?? 0) * mm, (m[14] ?? 0) * mm);
    return { name: typeof node.name === "string" && node.name !== "" ? node.name.slice(0, 120) : `Bone ${i + 1}`, parent: above === -1 ? -1 : (place.get(above) ?? -1), at: spot };
  });
  const skins = (doc.skins ?? []).map(({ joints, inverseBindMatrices }) => {
    const back = inverseBindMatrices === undefined ? null : read(inverseBindMatrices, "MAT4", "bones");
    if (back && back.length < joints.length * 16) throw new ImportBodyError("The glTF's bones don't all say where they were bound");
    return joints.map((joint, i) => {
      const [bone, m] = [place.get(joint), at.get(joint)];
      if (bone === undefined || !m) throw new ImportBodyError(`The glTF's bone ${joint} isn't in its scene`);
      return { bone, move: back ? mul(m, back.slice(i * 16, i * 16 + 16)) : m };
    });
  });
  return { bones, skins };
}

interface PointList {
  /** Its first one's place among all of them. */
  readonly start: number;
  readonly points: number;
  /** Its bones turn it inside out, so its triangles go round the other way. */
  readonly mirrored: boolean;
}

/** Read a rigged glTF file (`.glb`, or `.gltf` with everything inside it). `mmPerUnit`: glTF is in metres, so 1000 unless its maker says otherwise. */
export function readRiggedGltf(file: Uint8Array, { mmPerUnit = 1000 }: { readonly mmPerUnit?: number } = {}): RiggedBody {
  if (!(mmPerUnit > 0) || !Number.isFinite(mmPerUnit)) throw new ImportBodyError("The file's scale must be a positive number (millimetres per file unit)");
  const gltf = openGltf(file);
  const { doc, read } = gltf;
  const nodes = placedNodes(doc);
  const { bones, skins } = bonesOf(gltf, nodes, mmPerUnit);
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], boneIndex: number[] = [], boneWeight: number[] = [];
  /** By material, so each is drawn in one go. */
  const drawn = new Map<number, number[]>();
  let still = 0, crowded = 0, shapes = 0;
  /** The points already read, by what names them: most programs keep one list for every material of a character. */
  const lists = new Map<string, PointList>();

  /** Put a piece's points with the rest, where its bones hold them when the file is opened. */
  const addPoints = ({ attributes: { NORMAL, TEXCOORD_0, JOINTS_0, WEIGHTS_0, JOINTS_1, WEIGHTS_1 } }: GltfPrimitive, p: readonly number[], index: readonly number[], skin: Bones["skins"][number]): PointList => {
    const points = p.length / 3;
    const start = positions.length / 3;
    const n = NORMAL === undefined ? facing(p, index) : read(NORMAL, "VEC3", "normals");
    const uv = TEXCOORD_0 === undefined ? null : read(TEXCOORD_0, "VEC2", "picture coordinates");
    const pairs = [...(JOINTS_0 !== undefined && WEIGHTS_0 !== undefined ? [[JOINTS_0, WEIGHTS_0] as const] : []), ...(JOINTS_1 !== undefined && WEIGHTS_1 !== undefined ? [[JOINTS_1, WEIGHTS_1] as const] : [])];
    const sets = pairs.map(([j, w]) => ({ joints: read(j, "VEC4", "bones"), weights: read(w, "VEC4", "bone weights") }));
    if ([n.length / 3, ...(uv ? [uv.length / 2] : []), ...sets.flatMap((s) => [s.joints.length / 4, s.weights.length / 4])].some((l) => l < points)) throw new ImportBodyError("The glTF's points don't all say how they are drawn or what they follow");
    let mirrored = 0;
    for (let v = 0; v < points; v++) {
      const pulls = new Map<number, { weight: number; move: Mat }>();
      for (const { joints, weights } of sets) for (let k = 0; k < 4; k++) {
        const weight = weights[v * 4 + k] ?? 0;
        if (!(weight > 0)) continue;
        const joint = skin[joints[v * 4 + k] ?? -1];
        if (!joint) throw new ImportBodyError("The glTF has a point that follows a bone it doesn't have");
        pulls.set(joint.bone, { weight: weight + (pulls.get(joint.bone)?.weight ?? 0), move: joint.move });
      }
      if (pulls.size === 0) throw new ImportBodyError("The glTF has a point that follows no bone");
      const all = [...pulls].sort(([a, x], [b, y]) => y.weight - x.weight || a - b);
      if (all.length > BONES_EACH) crowded++;
      const kept = all.slice(0, BONES_EACH);
      const sum = kept.reduce((s, [, { weight }]) => s + weight, 0);
      const m = new Array<number>(16).fill(0);
      for (const [, { weight, move }] of kept) for (let k = 0; k < 16; k++) m[k] = (m[k] ?? 0) + ((move[k] ?? 0) * weight) / sum;
      const moved = (from: readonly number[], shift: 0 | 1) => [0, 1, 2].map((r) => (m[r] ?? 0) * (from[v * 3] ?? 0) + (m[r + 4] ?? 0) * (from[v * 3 + 1] ?? 0) + (m[r + 8] ?? 0) * (from[v * 3 + 2] ?? 0) + shift * (m[r + 12] ?? 0));
      const [x = 0, y = 0, z = 0] = moved(p, 1);
      positions.push(...turned(x * mmPerUnit, y * mmPerUnit, z * mmPerUnit));
      const [nx = 0, ny = 0, nz = 0] = moved(n, 0);
      const long = Math.hypot(nx, ny, nz) || 1;
      normals.push(...turned(nx / long, ny / long, nz / long));
      // A glTF picture's coordinates start at its top.
      uvs.push(uv?.[v * 2] ?? 0, 1 - (uv?.[v * 2 + 1] ?? 0));
      for (let k = 0; k < BONES_EACH; k++) {
        boneIndex.push(kept[k]?.[0] ?? 0);
        boneWeight.push((kept[k]?.[1].weight ?? 0) / sum);
      }
      if (det3(m) < 0) mirrored++;
    }
    return { start, points, mirrored: mirrored > points / 2 };
  };

  const add = (prim: GltfPrimitive, skin: Bones["skins"][number]) => {
    const { POSITION, NORMAL, TEXCOORD_0, JOINTS_0, WEIGHTS_0, JOINTS_1, WEIGHTS_1 } = prim.attributes;
    if ((prim.mode ?? 4) !== 4 || POSITION === undefined) return;
    if (JOINTS_0 === undefined || WEIGHTS_0 === undefined) { still++; return; }
    if (prim.targets?.length) shapes++;
    // Without normals of their own, points face the way this piece's triangles do.
    const key = JSON.stringify([skins.indexOf(skin), POSITION, NORMAL ?? ["of", prim.indices], TEXCOORD_0, JOINTS_0, WEIGHTS_0, JOINTS_1, WEIGHTS_1]);
    const known = lists.get(key);
    const p = known ? null : read(POSITION, "VEC3", "positions");
    const points = known?.points ?? (p?.length ?? 0) / 3;
    if (!known && positions.length / 3 + points > RIG_LIMITS.vertices) throw new ImportBodyError(`The file has more than ${count(RIG_LIMITS.vertices, "corner")}. Simplify it in the program it came from`);
    const index = prim.indices === undefined ? Array.from({ length: points }, (_, i) => i) : read(prim.indices, "SCALAR", "indices");
    for (const v of index) if (!(v < points)) throw new ImportBodyError(`A triangle names corner ${v + 1}, which isn't in the file`);
    const list = known ?? (p ? addPoints(prim, p, index, skin) : { start: 0, points: 0, mirrored: false });
    lists.set(key, list);
    const { start, mirrored } = list;
    const material = prim.material ?? -1;
    const into = drawn.get(material) ?? [];
    drawn.set(material, into);
    for (let t = 0; t + 2 < index.length; t += 3) {
      const [a, b, c] = [start + (index[t] ?? 0), start + (index[t + 1] ?? 0), start + (index[t + 2] ?? 0)];
      if (mirrored) into.push(a, c, b);
      else into.push(a, b, c);
    }
    const total = [...drawn.values()].reduce((s, l) => s + l.length / 3, 0);
    if (total > RIG_LIMITS.triangles) throw new ImportBodyError(`The file has more than ${count(RIG_LIMITS.triangles, "triangle")}. Simplify it in the program it came from`);
  };

  for (const { node } of nodes) {
    if (node.mesh === undefined) continue;
    const mesh = doc.meshes?.[node.mesh];
    if (!mesh) throw new ImportBodyError(`The file names mesh ${node.mesh}, which isn't there`);
    const skin = node.skin === undefined ? undefined : skins[node.skin];
    if (node.skin !== undefined && !skin) throw new ImportBodyError(`The file names skeleton ${node.skin}, which isn't there`);
    if (!skin) { still += mesh.primitives.length; continue; }
    for (const prim of mesh.primitives) add(prim, skin);
  }
  if (drawn.size === 0) throw new ImportBodyError("Nothing the file draws follows its bones. Bind its surface to its skeleton, then export it again");

  const used = [...drawn.keys()];
  if (used.length > RIG_LIMITS.materials) throw new ImportBodyError(`The file wears ${count(used.length, "material")}; at most ${RIG_LIMITS.materials}. Join some in the program it came from`);
  const { materials, pictures } = materialsOf(gltf, used);
  const indices: number[] = [];
  const pieces = [...drawn.values()].map((list, material) => {
    const from = indices.length;
    for (const v of list) indices.push(v);
    return { material, from, count: list.length };
  });
  return {
    bones, positions: Float32Array.from(positions), normals: Float32Array.from(normals), uvs: Float32Array.from(uvs), boneIndex: Uint16Array.from(boneIndex), boneWeight: Float32Array.from(boneWeight),
    indices: Uint32Array.from(indices), pieces, materials, pictures, notes: leftOut(doc, { still, crowded, shapes }, used),
  };
}

function leftOut(doc: GltfDoc, { still, crowded, shapes }: { still: number; crowded: number; shapes: number }, used: readonly number[]): string[] {
  const seeThrough = used.filter((i) => (doc.materials?.[i]?.alphaMode ?? "OPAQUE") !== "OPAQUE").length;
  return [
    ...(doc.animations?.length ? [`Its ${count(doc.animations.length, "movement")} didn't come in. Say how it moves with PartBuilder.avatar or an interaction`] : []),
    ...(shapes > 0 ? ["Its face shapes didn't come in, so a face moves only where it has bones"] : []),
    ...(still > 0 ? [`${count(still, "piece")} that ${still === 1 ? "follows" : "follow"} no bone didn't come in`] : []),
    ...(crowded > 0 ? [`${count(crowded, "point")} followed more than ${BONES_EACH} bones and ${crowded === 1 ? "keeps" : "keep"} the strongest ${BONES_EACH}`] : []),
    ...(seeThrough > 0 ? [`${count(seeThrough, "see-through material")} came in solid`] : []),
    ...(used.some((i) => doc.materials?.[i]?.normalTexture !== undefined) ? ["The fine bumps painted on it (its normal maps) didn't come in"] : []),
    ...(used.some((i) => doc.materials?.[i]?.pbrMetallicRoughness?.metallicRoughnessTexture !== undefined) ? ["Its pictures of what shines didn't come in, so each material shines the same all over"] : []),
    ...(doc.cameras?.length ? ["Its cameras didn't come in"] : []),
  ];
}

/** Which way each corner faces where the file doesn't say, from the triangles round it. */
function facing(p: readonly number[], index: readonly number[]): number[] {
  const out = new Array<number>(p.length).fill(0);
  for (let t = 0; t + 2 < index.length; t += 3) {
    const [a, b, c] = [(index[t] ?? 0) * 3, (index[t + 1] ?? 0) * 3, (index[t + 2] ?? 0) * 3];
    const [ux, uy, uz, vx, vy, vz] = [(p[b] ?? 0) - (p[a] ?? 0), (p[b + 1] ?? 0) - (p[a + 1] ?? 0), (p[b + 2] ?? 0) - (p[a + 2] ?? 0), (p[c] ?? 0) - (p[a] ?? 0), (p[c + 1] ?? 0) - (p[a + 1] ?? 0), (p[c + 2] ?? 0) - (p[a + 2] ?? 0)];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) out[v + k] = (out[v + k] ?? 0) + (n[k] ?? 0);
  }
  return out;
}
