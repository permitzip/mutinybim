/**
 * @jest-environment node
 *
 * The structural visual library: every piece is a valid part type, draws a valid self-contained GLB at its own size and
 * origin, follows a changed size without stretching its holes, and falls back to its plain body when it can't draw one.
 */
import {
  allVisualAssets, builtinPartType, listVisualAssets, localBounds, materialOf, PART_VISUAL_FIT_MM, PART_VISUAL_PARAM, partTypeDefinitionSchema, partTypeIssues, partVisual, resolveGeometry, visualAssetRowProblems, withPartVisual,
  type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { STRUCTURAL_VISUAL_ASSETS, STRUCTURAL_VISUAL_PART_TYPES, STRUCTURAL_VISUAL_PIECES, structuralPartTypeId, structuralVisualId } from "../src";

installFirstPartyAddOns();

interface Gltf {
  readonly asset: { readonly version: string };
  readonly buffers: readonly { readonly byteLength: number; readonly uri?: string }[];
  readonly images?: unknown;
  readonly bufferViews: readonly { readonly byteOffset: number; readonly byteLength: number }[];
  readonly accessors: readonly { readonly bufferView: number; readonly componentType: number; readonly count: number; readonly type: string }[];
  readonly meshes: readonly { readonly primitives: readonly { readonly attributes: { readonly POSITION: number; readonly NORMAL: number }; readonly indices: number; readonly material: number }[] }[];
  readonly materials: readonly { readonly name: string; readonly extras?: { readonly finish?: string } }[];
}

/** The file as its own numbers, in the part's millimetres with z up. */
function open(uri: string) {
  const bytes = Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64");
  expect(bytes.readUInt32LE(0)).toBe(0x46546c67);
  expect(bytes.readUInt32LE(4)).toBe(2);
  expect(bytes.readUInt32LE(8)).toBe(bytes.length);
  const jsonLength = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString("utf8")) as Gltf;
  const bin = bytes.subarray(28 + jsonLength);
  expect(gltf.buffers).toHaveLength(1);
  expect(gltf.buffers[0]?.byteLength).toBe(bin.length);
  const floats = (i: number) => {
    const a = gltf.accessors[i], v = a && gltf.bufferViews[a.bufferView];
    if (!a || !v) throw new Error("missing accessor");
    return Array.from({ length: a.count * 3 }, (_, k) => bin.readFloatLE(v.byteOffset + k * 4));
  };
  const ints = (i: number) => {
    const a = gltf.accessors[i], v = a && gltf.bufferViews[a.bufferView];
    if (!a || !v) throw new Error("missing accessor");
    return Array.from({ length: a.count }, (_, k) => (a.componentType === 5123 ? bin.readUInt16LE(v.byteOffset + k * 2) : bin.readUInt32LE(v.byteOffset + k * 4)));
  };
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let triangles = 0, inward = 0, broken = 0, volume = 0;
  for (const p of gltf.meshes.flatMap((m) => m.primitives)) {
    // glTF metres, y up → millimetres, z up.
    const turn = (v: number[], k: number): [number, number, number] => [v[k * 3] ?? 0, -(v[k * 3 + 2] ?? 0), v[k * 3 + 1] ?? 0];
    const pos = floats(p.attributes.POSITION), nrm = floats(p.attributes.NORMAL), idx = ints(p.indices);
    for (let i = 0; i < idx.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => turn(pos, idx[i + k] ?? -1).map((v) => v * 1000)) as [number, number, number][];
      const n = turn(nrm, idx[i] ?? -1);
      if (!a || !b || !c) continue;
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const x = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
      const area = Math.hypot(...x);
      triangles++;
      if (![...a, ...b, ...c, ...n].every(Number.isFinite) || Math.abs(Math.hypot(...n) - 1) > 1e-3) broken++;
      if (area > 1e-2 && (x[0]! * n[0] + x[1]! * n[1] + x[2]! * n[2]) / area < 0.3) inward++;
      volume += (a[0] * x[0]! + a[1] * x[1]! + a[2] * x[2]!) / 6;
      for (const q of [a, b, c]) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, q[k]!); max[k] = Math.max(max[k]!, q[k]!); }
    }
  }
  return { gltf, bytes: bytes.length, min, max, triangles, inward, broken, volume };
}

const typeOf = (slug: string): PartTypeDefinition => {
  const type = builtinPartType(structuralPartTypeId(slug));
  if (!type) throw new Error(`no part type for ${slug}`);
  return type.definition;
};
const uriOf = (slug: string, values: Record<string, number> = {}, def = typeOf(slug)) => partVisual(def, { values })?.uri;
const mustOpen = (uri: string | undefined) => { if (!uri) throw new Error("no detailed model"); return open(uri); };

const table = STRUCTURAL_VISUAL_PIECES.map((p) => [p.slug, p] as const);

describe("every structural piece", () => {
  it.each(table)("%s is a valid part with a valid model at its own size", (slug, piece) => {
    const def = typeOf(slug);
    expect(partTypeIssues(def)).toEqual([]);
    expect(piece.materials.map((id) => materialOf(id)?.id)).toEqual(piece.materials);
    const m = mustOpen(uriOf(slug));
    expect(m.gltf.asset.version).toBe("2.0");
    // Self-contained: nothing to fetch, no pictures to carry.
    expect(m.gltf.buffers[0]?.uri).toBeUndefined();
    expect(m.gltf.images).toBeUndefined();
    expect({ broken: m.broken, inward: m.inward }).toEqual({ broken: 0, inward: 0 });
    expect(m.volume).toBeGreaterThan(0);
    for (const mat of m.gltf.materials) if (mat.extras?.finish) expect(materialOf(mat.extras.finish)?.id).toBe(mat.extras.finish);
    // Where it stands and how big it is are the plain body's.
    const own = localBounds(resolveGeometry(def));
    for (const k of [0, 1, 2] as const) {
      expect(Math.abs((m.min[k] ?? NaN) - own.min[k])).toBeLessThanOrEqual(PART_VISUAL_FIT_MM);
      expect(Math.abs((m.max[k] ?? NaN) - own.max[k])).toBeLessThanOrEqual(PART_VISUAL_FIT_MM);
    }
    expect(m.triangles).toBeLessThan(9_000);
    expect(m.bytes).toBeLessThan(700_000);
  });

  it("has its own shape: no two pieces share a mesh", () => {
    expect(new Set(STRUCTURAL_VISUAL_PIECES.map((p) => uriOf(p.slug))).size).toBe(STRUCTURAL_VISUAL_PIECES.length);
  });
});

describe("the catalog", () => {
  it("lists every piece once, with its type, sizes basis, origin and license", () => {
    const rows = STRUCTURAL_VISUAL_ASSETS;
    expect(rows).toHaveLength(83);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    expect(new Set(allVisualAssets().map((r) => r.id)).size).toBe(allVisualAssets().length);
    expect(visualAssetRowProblems(rows)).toEqual([]);
    for (const r of rows) {
      expect(r).toMatchObject({ domain: "structural", license: "Apache-2.0", source: "builtin", dimensionBasis: "illustrative", format: "glb" });
      expect(r.origin).toBeTruthy();
      expect(r.componentType).toBeTruthy();
      expect(r.tags?.length).toBeGreaterThan(1);
      expect(builtinPartType(r.partTypeId ?? "")?.definition.typeValues[PART_VISUAL_PARAM.name]).toBe(r.partVisualId);
      expect(r.uri.startsWith("data:model/gltf-binary;base64,")).toBe(true);
    }
  });

  it("is found by category, material, component and words", () => {
    const slugs = (filter: Parameters<typeof listVisualAssets>[0]) => listVisualAssets({ domain: "structural", ...filter }).map((r) => r.id).filter((id) => STRUCTURAL_VISUAL_ASSETS.some((a) => a.id === id));
    expect(slugs({ category: "Trusses" })).toHaveLength(5);
    expect(slugs({ componentType: "Hanger" })).toHaveLength(4);
    expect(slugs({ query: "hurricane" })).toEqual([structuralVisualId("hurricane-tie")]);
    expect(slugs({ materialId: "struct.cast_concrete" }).length).toBeGreaterThanOrEqual(3);
  });

  it("makes no mesh to list, filter or search", () => {
    // A fresh copy of the library, so nothing is already made.
    jest.isolateModules(() => {
      const { Sculpture } = jest.requireActual<typeof import("../src/visual-assets/sculpt")>("../src/visual-assets/sculpt");
      const made = jest.spyOn(Sculpture.prototype, "toGlb");
      const fresh = jest.requireActual<typeof import("../src/visual-assets")>("../src/visual-assets");
      const read = fresh.STRUCTURAL_VISUAL_ASSETS.map(({ name, category, componentType, materialIds, origin, boundsMm }) => ({ name, category, componentType, materialIds, origin, boundsMm }));
      expect(read).toHaveLength(83);
      expect(made).not.toHaveBeenCalled();
      expect(fresh.STRUCTURAL_VISUAL_ASSETS[0]?.uri).toContain("data:");
      expect(made).toHaveBeenCalledTimes(1);
    });
  });

  it("claims no approval, capacity or maker", () => {
    const words = JSON.stringify(STRUCTURAL_VISUAL_PIECES.map(({ name, description, origin, tags }) => ({ name, description, origin, tags })));
    expect(words).not.toMatch(/approved|certified|equivalent|allowable|capacity|\blbs?\b|\bkips?\b|®|™/i);
  });
});

describe("sizes", () => {
  it("follows a longer joist without moving its section", () => {
    const m = mustOpen(uriOf("i-joist", { length: 6000 }));
    expect(m.max[0]).toBeCloseTo(6000, 0);
    const short = mustOpen(uriOf("i-joist"));
    expect([m.max[1], m.max[2]]).toEqual([short.max[1], short.max[2]]);
  });

  it("keeps a block's section when it is made longer, and a long bar inside the triangle budget", () => {
    const [a, b] = [mustOpen(uriOf("cmu-unit")), mustOpen(uriOf("cmu-unit", { length: 600 }))];
    expect(b.max[0]).toBeCloseTo(600, 1);
    expect([b.max[1], b.max[2]]).toEqual([a.max[1], a.max[2]]);
    // The same section at both lengths: more length is more cell, so the solid share of the unit goes down.
    expect(b.volume / (600 * a.max[1]! * a.max[2]!)).toBeLessThan(a.volume / (a.max[0]! * a.max[1]! * a.max[2]!));
    // Ribs are capped so a long bar stays inside the triangle budget; it is still valid and reaches its length.
    const long = mustOpen(uriOf("rebar-straight", { length: 12000 }));
    expect(long.max[0]).toBeCloseTo(12000, 0);
    expect(long.broken + long.inward).toBe(0);
    expect(long.triangles).toBeLessThan(9000);
  });

  it("lays a block wall in running bond, and a tie too small for its bar keeps the plain body", () => {
    const wall = mustOpen(uriOf("reinforced-cmu-wall"));
    expect(wall.broken + wall.inward).toBe(0);
    expect(wall.triangles).toBeGreaterThan(400);
    expect(uriOf("rebar-tie", { width: 60 })).toBeUndefined();
  });

  it("adds nails to a longer strap and never stretches a hole", () => {
    /** Heights of the punched holes: the vertical extent of each ring of hole wall. */
    const holeSizes = (uri: string | undefined) => {
      const b = Buffer.from((uri ?? "").slice((uri ?? "").indexOf(",") + 1), "base64");
      const n = b.readUInt32LE(12), g = JSON.parse(b.subarray(20, 20 + n).toString("utf8")) as Gltf, bin = b.subarray(28 + n);
      const sizes = new Set<number>();
      let count = 0;
      for (const p of g.meshes.flatMap((m) => m.primitives)) {
        const a = g.accessors[p.attributes.POSITION], v = a && g.bufferViews[a.bufferView];
        if (!a || !v) continue;
        // A nail head's dome is the same ring; its rim radius is what must hold.
        const ys = Array.from({ length: a.count }, (_, i) => [bin.readFloatLE(v.byteOffset + i * 12) * 1000, bin.readFloatLE(v.byteOffset + i * 12 + 4) * 1000] as const);
        const crowns = ys.filter(([x]) => x > 2.9).map(([, y]) => y).sort((p1, q) => p1 - q);
        for (let i = 0; i < crowns.length;) { let j = i; while (j + 1 < crowns.length && crowns[j + 1]! - crowns[j]! < 6) j++; sizes.add(Math.round((crowns[j]! - crowns[i]!) * 10) / 10); count++; i = j + 1; }
      }
      return { sizes: [...sizes], count };
    };
    const short = holeSizes(uriOf("strap-tie", { height: 400 })), long = holeSizes(uriOf("strap-tie", { height: 900 }));
    expect(short.count).toBeGreaterThan(0);
    expect(long.count).toBeGreaterThan(short.count);
    expect(long.sizes).toEqual(short.sizes);
  });

  it("keeps the plain body outside the sizes a piece was drawn for, or when its sizes don't go together", () => {
    expect(uriOf("floor-joist", { length: 50_000 })).toBeUndefined();
    const def = typeOf("w-beam");
    expect(uriOf("w-beam", {}, { ...def, typeValues: { ...def.typeValues, depth: 90, flange: 80 } })).toBeUndefined();
    expect(resolveGeometry(def).length).toBeGreaterThan(0);
  });

  it("never draws a jack stud shorter than its body: a jack taller than the king keeps the plain body", () => {
    const def = typeOf("king-and-jack-studs");
    // Each of the two lengths is allowed alone, in the library's defaults and in a placed override.
    expect(uriOf("king-and-jack-studs", { height: 1000, jack_height: 2000 })).toBeUndefined();
    expect(uriOf("king-and-jack-studs", { height: 2000, jack_height: 1000 })).toBeTruthy();
    expect(uriOf("king-and-jack-studs", { height: 2000, jack_height: 2000 })).toBeTruthy();
    const tall = { ...def, typeValues: { ...def.typeValues, jack_height: 2000, height: 1000 } };
    expect(partVisual(tall, { values: {} })).toBeUndefined();
    expect(partVisual(tall, { values: { height: 2400 } })?.uri).toBeTruthy();
    // The plain body is what reaches 2000 mm, so the mesh must not stop short of it.
    const body = resolveGeometry({ ...def, typeValues: { ...def.typeValues, height: 1000, jack_height: 2000 } });
    expect(body.length).toBeGreaterThan(0);
    const mesh = mustOpen(uriOf("king-and-jack-studs", { height: 2400, jack_height: 2000 }));
    expect(mesh.max[2]).toBeCloseTo(2400, 0);
  });

  it("falls back on a name nobody drew, and leaves other fixed models alone", () => {
    const def = typeOf("joist-hanger");
    expect(uriOf("joist-hanger", {}, { ...def, typeValues: { ...def.typeValues, [PART_VISUAL_PARAM.name]: "structural.nothing" } })).toBeUndefined();
    const fixed = { ...def, visualAsset: { format: "glb" as const, uri: "/fixed.glb" } };
    expect(partVisual(fixed, { values: {} })?.uri).toBe("/fixed.glb");
  });

  it("goes only on a part it fits", () => {
    const { [PART_VISUAL_PARAM.name]: _drop, ...rest } = typeOf("floor-joist").typeValues;
    const plain: PartTypeDefinition = { ...typeOf("floor-joist"), typeParams: typeOf("floor-joist").typeParams.filter((p) => p.name !== PART_VISUAL_PARAM.name), typeValues: rest };
    const good = withPartVisual(plain, structuralVisualId("floor-joist"));
    expect(good.ok && partVisual(good.definition, { values: {} })?.uri).toBeTruthy();
    expect(good.ok && resolveGeometry(good.definition)).toEqual(resolveGeometry(plain));
    expect(withPartVisual(plain, structuralVisualId("post-cap")).ok).toBe(false);
    expect(withPartVisual(plain, "structural.nothing").ok).toBe(false);
  });
});

describe("saved work", () => {
  it.each(table)("%s reads back from JSON as the same part and the same mesh", (slug) => {
    const again = partTypeDefinitionSchema.parse(JSON.parse(JSON.stringify(typeOf(slug))));
    expect(again).toEqual(typeOf(slug));
    expect(uriOf(slug, {}, again)).toBe(uriOf(slug));
  });

  it("carries no mesh in the saved type", () => {
    expect(JSON.stringify(STRUCTURAL_VISUAL_PART_TYPES)).not.toContain("data:model");
  });
});

describe("many of the same", () => {
  it("shares one mesh between equal parts and stays quick", () => {
    const def = typeOf("floor-joist");
    const first = partVisual(def, { values: { length: 4000 } })?.uri;
    const start = performance.now();
    let same = 0;
    for (let i = 0; i < 2_000; i++) if (partVisual(def, { values: { length: 4000 } })?.uri === first) same++;
    expect(same).toBe(2_000);
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});
