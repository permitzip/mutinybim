import path from "node:path";
import {
  buildFederationFrame, confirmFederationMilestone, exportFederationFrame, federationActivitiesFromNativeStages,
  FederationError, prepareFederationMilestone, readFederationMilestone, type FederationFrameMode,
} from "@permitzip/bim-kernel";
import type { MutinyIo } from "./cli";
import { parseModelFile } from "./model-file";

const decode = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
const encode = (text: string) => new TextEncoder().encode(text);

export interface CoordinationCliArgs {
  readonly positional: readonly string[];
  readonly named: ReadonlyMap<string, string>;
}

async function jsonFile(io: MutinyIo, file: string): Promise<unknown> {
  try {
    return JSON.parse(decode(await io.readFile(file)));
  } catch (error) {
    throw new FederationError(`Could not read ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function value(args: CoordinationCliArgs, key: string): string {
  const found = args.named.get(key);
  if (!found) throw new FederationError(`Give --${key}.`);
  return found;
}

async function newFile(io: MutinyIo, file: string): Promise<void> {
  if (await io.readFileIfExists(file)) throw new FederationError(`${file} already exists. Use a new path to keep earlier evidence.`);
}

/** Local test or embedders may only offer the basic filesystem port. */
async function writeEvidence(io: MutinyIo, file: string, bytes: Uint8Array): Promise<void> {
  if (io.writeNewFile) return io.writeNewFile(file, bytes);
  await newFile(io, file);
  return io.writeFile(file, bytes);
}

/** Local-file paths stay out of receipts. The user selects a map of relative filenames. */
function sourceMap(raw: unknown, mapFile: string): ReadonlyMap<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new FederationError("The source map needs an object from source IDs to filenames.");
  const out = new Map<string, string>();
  const folder = path.dirname(path.resolve(mapFile));
  for (const [id, file] of Object.entries(raw)) {
    if (typeof file !== "string" || /[\\:\u0000-\u001f]/.test(file) || file.split("/").some((part) => !part || part === "." || part === "..")) {
      throw new FederationError(`Use a relative filename inside the source-map folder for ${id}.`);
    }
    out.set(id, path.join(folder, ...file.split("/")));
  }
  return out;
}

export async function runCoordinationCli(io: MutinyIo, args: CoordinationCliArgs): Promise<{ readonly body: unknown; readonly message: string }> {
  const [action, file, extra] = args.positional;
  if (!file || extra || !["preview", "frame", "stages"].includes(action ?? "")) throw new FederationError("Use mutiny coordinate <preview|frame|stages> <JSON file>.");
  if (action === "preview") {
    const out = value(args, "out");
    await newFile(io, out);
    const previousPath = args.named.get("previous");
    const previous = previousPath && readFederationMilestone(await jsonFile(io, previousPath));
    const milestone = prepareFederationMilestone(await jsonFile(io, file), previous || undefined);
    await writeEvidence(io, out, encode(`${JSON.stringify(milestone, null, 2)}\n`));
    return { body: { status: "previewed", file: out, milestone: milestone.sha256, members: milestone.plan.members.length },
      message: `Previewed ${milestone.plan.members.length} members in ${out}. Review it before exporting. Review digest ${milestone.sha256}.` };
  }

  const receipt = readFederationMilestone(await jsonFile(io, file));
  const milestone = action === "frame" ? confirmFederationMilestone(receipt, value(args, "confirm")) : receipt;
  const mapPath = value(args, "sources");
  const files = sourceMap(await jsonFile(io, mapPath), mapPath);
  const mode = args.named.get("mode") ?? "coordination";
  if (mode !== "coordination" && mode !== "planned" && mode !== "observed") throw new FederationError("Choose coordination, planned, or observed mode.");
  const known = new Set(milestone.plan.sources.map((source) => source.id));
  for (const id of files.keys()) if (!known.has(id)) throw new FederationError(`The reviewed milestone has no source named ${id}.`);

  const snapshots = new Map<string, Uint8Array>();
  for (const [id, name] of files) {
    const bytes = await io.readFileIfExists(name);
    if (bytes) snapshots.set(id, bytes);
  }
  const input = {
    bytesFor: (source: { readonly id: string }) => snapshots.get(source.id),
    modelFrom: (bytes: Uint8Array, source: { readonly id: string }) => parseModelFile(decode(bytes), source.id),
  };
  if (action === "stages") {
    const body = federationActivitiesFromNativeStages(milestone, input);
    return { body, message: `${body.activities.length} planned activities and ${body.unread.length} members without readable stage dates. Use --json to read the candidate mappings.` };
  }

  const out = value(args, "out");
  if (!out.toLowerCase().endsWith(".glb")) throw new FederationError("Write the 3D frame to a new .glb file.");
  const manifestFile = `${out}.json`;
  await newFile(io, out);
  await newFile(io, manifestFile);
  const frame = buildFederationFrame(milestone, value(args, "date"), mode satisfies FederationFrameMode, input);
  const { glb, manifest } = exportFederationFrame(frame);
  await writeEvidence(io, out, glb);
  await writeEvidence(io, manifestFile, encode(manifest));
  const missing = frame.rows.filter((row) => row.geometry === "source-unavailable" || row.geometry === "no-3d-geometry").length;
  return { body: { status: "written", out, manifest: manifestFile, built: frame.scene.nodes.length, missing },
    message: `Wrote ${out} and ${manifestFile}. ${frame.scene.nodes.length} meshes, ${missing} selected members with unavailable geometry. No source model was changed.` };
}
