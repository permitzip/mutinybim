/**
 * Makes MutinyBIM character files from a folder of FBX characters, TGA
 * pictures and FBX movements, such as Microsoft Rocketbox.
 *
 *   node --import tsx tools/characters/convert.ts <recipe.json> --from <folder> --to <folder>
 *
 * The recipe says which characters, how each is named, how it stands and
 * goes along, and which marks in its pictures are covered. It writes a file for
 * each, named by its digest, and `figures.json`, the list a host offers them
 * from. The files are never put in this repository. See README.md.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readRiggedGltf } from "@permitzip/bim-geometry";
import { writeSkinFile, type SkinFile } from "@permitzip/bim-kernel";
import { FIGURE_LIST_FORMAT, figureFileName, figureListSchema, type FigureList, type OfferedFigure } from "@permitzip/bim-library";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { z } from "zod";
import { armsClear, type Limbs } from "./clear";
import { figureToGlb, type FigureMaterial } from "./figure";
import { handsOf } from "./hands";
import { covered, greenTurned, readTga, roughnessPicture, shrunk, slopesAgree, writeJpeg, writePng, type Cover } from "./pictures";

const share = z.number().min(0).max(1);
const corner = z.tuple([share, share]);
/** What each movement is called in a file. They are in this order in it. */
const NAMES = { still: "Idle", walk: "Walk", run: "Jog", sprint: "Sprint", crouch: "Crouch", sit: "Sit" } as const;
const WHENS = ["still", "walk", "run", "sprint", "crouch", "sit"] as const;
/** In these the hands belong on the thighs. */
const HANDS_ON: ReadonlySet<string> = new Set([NAMES.crouch, NAMES.sit]);

const recipeSchema = z.strictObject({
  source: z.strictObject({ author: z.string(), license: z.string(), url: z.string(), copyright: z.string(), revision: z.string() }),
  /** Joints of one leg from the hip down, the head, and the bones that keep still. */
  leg: z.array(z.string()).min(2),
  head: z.string(),
  still: z.string(),
  /** The forearm and the hand on one side, whose colors whoever walks as them sees. */
  arm: z.tuple([z.string(), z.string()]),
  /** Keeps the arms out of a belt or a vest: the bones they may not go into, and for the left and the right arm the bone that takes it out and those that must stay clear. Patterns, but for `upper`. */
  clear: z.strictObject({ trunk: z.string(), left: z.strictObject({ upper: z.string(), lower: z.string() }), right: z.strictObject({ upper: z.string(), lower: z.string() }) }).optional(),
  /** How much they lean into starts, stops and turns, 0 to 1. */
  lean: share.optional(),
  figures: z.array(z.strictObject({
    id: z.string(), name: z.string(),
    /** The character's folder: an FBX in Export, pictures in Textures. */
    folder: z.string(),
    motions: z.partialRecord(z.enum(WHENS), z.string()),
    /** They wear gloves. Without it their hands are bare. */
    gloves: z.boolean().optional(),
    /** The low-poly worker drawn in their place in a walk where they can't be. */
    lowPoly: z.string().optional(),
    /** Prints, labels and makers' marks to cover, by the surface they are on. */
    cover: z.record(z.string(), z.array(z.strictObject({ at: corner, size: corner, from: corner.optional() }))).optional(),
    /** Longest sides of its pictures that differ from `SIDE`, for a smaller file. */
    sides: z.partialRecord(z.enum(["color", "body", "normal", "shine", "clear"]), z.number().int().min(64).max(4096)).optional(),
  })).min(1),
});
type Recipe = z.infer<typeof recipeSchema>;

/** Sides of the pictures, by what they say. */
const SIDE = { color: 2048, body: 2048, normal: 1024, shine: 512, clear: 1024 };
const QUALITY = { color: 86, normal: 90, shine: 88 } as const;
/** Skin and the wet edge of an eye never shine like glass: less rough than this shows as white spots. */
const LEAST_ROUGHNESS = 0.36;
/** Shades of each color kept in hair: enough for strands, and a third of the file. */
const HAIR_SHADES = 64;

/** The pictures of one surface, from the files whose names have it in them. */
function pictured(name: string, files: ReadonlyMap<string, Uint8Array>, covers: readonly Cover[], side: typeof SIDE): FigureMaterial {
  const read = (kind: string) => {
    const bytes = files.get(`${name}_${kind}`);
    return bytes && readTga(bytes);
  };
  const color = read("color"), normal = read("normal"), shine = read("specular");
  if (!color) throw new Error(`There is no picture ${name}_color.`);
  const title = `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  if (name === "opacity") return { name: "Hair", clear: true, color: writePng(shrunk(color, side.clear), HAIR_SHADES) };
  const small = Math.max(color.width, color.height) === Math.min(color.width, color.height) ? 1 : 0.5;
  const upright = normal && (slopesAgree(normal) < 0 ? greenTurned(normal) : normal);
  // A color filled in leaves the bumps under it: they are the cloth's.
  const moved = covers.filter((c) => c.from);
  return {
    name: title,
    color: writeJpeg(shrunk(covered(color, covers), side.color * small), QUALITY.color),
    ...(upright ? { normal: writeJpeg(shrunk(covered(upright, moved), (name === "body" ? side.body : side.normal) * small), QUALITY.normal) } : {}),
    ...(shine ? { roughness: writeJpeg(shrunk(roughnessPicture(shine, LEAST_ROUGHNESS), side.shine), QUALITY.shine) } : {}),
  };
}

const fbx = (bytes: Uint8Array) => {
  // The loader looks for the page it is on. Pictures are read here, not by it.
  const page = globalThis as { window?: unknown; document?: unknown };
  page.window ??= globalThis;
  page.document ??= { createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }) };
  return new FBXLoader().parse(Uint8Array.from(bytes).buffer, "");
};

export function limbsOf({ trunk, left, right }: NonNullable<Recipe["clear"]>): Limbs {
  return { trunk: new RegExp(trunk), arms: [{ out: 1, upper: left.upper, lower: new RegExp(left.lower) }, { out: -1, upper: right.upper, lower: new RegExp(right.lower) }] };
}

/** One figure of the recipe as a character file, with what a list says of it. */
export async function convertFigure(recipe: Recipe, figure: Recipe["figures"][number], from: string) {
  const at = (...path: string[]) => join(from, ...path);
  const model = readdirSync(at(figure.folder, "Export")).filter((f) => f === `${basename(figure.folder)}.fbx`)[0];
  if (!model) throw new Error(`There is no ${basename(figure.folder)}.fbx in ${figure.folder}/Export.`);
  // f008_body_color.tga: whose, which surface, and what it says of it.
  const pictures = new Map(readdirSync(at(figure.folder, "Textures")).filter((f) => f.endsWith(".tga")).map((f) => [f.slice(f.indexOf("_") + 1, -4), new Uint8Array(readFileSync(at(figure.folder, "Textures", f)))]));
  const given = WHENS.flatMap((when) => { const file = figure.motions[when]; return file ? [{ when, name: NAMES[when], from: fbx(readFileSync(at(file))) }] : []; });
  const glb = figureToGlb(fbx(readFileSync(at(figure.folder, "Export", model))), {
    clips: given, leg: recipe.leg, still: new RegExp(recipe.still), copyright: recipe.source.copyright,
    material: (own) => { const name = own.slice(own.indexOf("_") + 1); return pictured(name, pictures, figure.cover?.[name] ?? [], { ...SIDE, ...figure.sides }); },
  });
  const { author, license, url } = recipe.source;
  const source = { title: figure.name, author, license, url };
  const must = (made: SkinFile | string) => { if (typeof made === "string") throw new Error(`${figure.name}: ${made}`); return made; };
  const rig = readRiggedGltf(glb, { stand: NAMES.still });
  const recorded = must(writeSkinFile(rig, source));
  // An arm that has gone out can be drawn by other joints, so look again.
  let file = recorded;
  if (recipe.clear) for (let pass = 0; pass < 2; pass++) file = must(writeSkinFile({ ...rig, moves: armsClear(file, limbsOf(recipe.clear), HANDS_ON) }, source));
  const runs = given.some(({ when }) => when === "run" || when === "sprint");
  return { file, glb, listed: { id: figure.id, name: figure.name, digest: file.info.digest, bytes: file.bytes.length, source, motions: Object.fromEntries(given.map(({ when, name }) => [when, name])), ...(runs && recipe.lean !== undefined ? { lean: recipe.lean } : {}), head: recipe.head, ...(figure.lowPoly ? { lowPoly: figure.lowPoly } : {}), hands: await handsOf(file, recipe.arm, figure.gloves) } };
}

export function readRecipe(text: string): Recipe {
  const read = recipeSchema.safeParse(JSON.parse(text));
  if (!read.success) throw new Error(`The recipe can't be read: ${z.prettifyError(read.error)}`);
  return read.data;
}

async function main(args: readonly string[]): Promise<void> {
  const after = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const [recipeFile] = args, from = after("--from"), to = after("--to");
  if (!recipeFile || recipeFile.startsWith("--") || !from || !to) throw new Error("Usage: node --import tsx tools/characters/convert.ts <recipe.json> --from <folder> --to <folder>");
  const recipe = readRecipe(readFileSync(recipeFile, "utf8"));
  mkdirSync(to, { recursive: true });
  const figures: OfferedFigure[] = [];
  for (const figure of recipe.figures) {
    const { file, listed } = await convertFigure(recipe, figure, from);
    writeFileSync(join(to, figureFileName(listed.digest)), file.bytes);
    console.log(`${listed.id}: ${(listed.bytes / 1e6).toFixed(2)} MB, ${file.info.triangles} triangles, ${listed.digest}`);
    figures.push(listed);
  }
  const list: FigureList = figureListSchema.parse({ format: FIGURE_LIST_FORMAT, version: 1, figures });
  writeFileSync(join(to, "figures.json"), `${JSON.stringify(list, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
