import { camera3dSchema, canonicalJson, cropBox3dSchema, sha256HexOf, type BimElement } from "@permitzip/bim-kernel";
import { z } from "zod";
import type { SyncClient } from "../client";

type Reader = Pick<SyncClient, "confirmedModel" | "request">;
const id = z.string().min(1).max(160).refine((value) => !!value.trim());
const revision = z.number().int().nonnegative();
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const maxBytes = 8 * 1024 * 1024;
const sourceSchema = z.strictObject({ modelId: id, versionId: id, revision, viewId: id });
const imageSchema = z.strictObject({ format: z.literal("png"), bytes: z.number().int().min(33).max(maxBytes),
  width: z.number().int().min(1).max(16_384), height: z.number().int().min(1).max(16_384), sha256: digest });
const body = z.strictObject({ format: z.literal("mutiny.concept-image.v1"), use: z.literal("concept_only"), source: sourceSchema,
  cameraDigest: digest, image: imageSchema });
const schema = body.extend({ digest });
export type ConceptImageSource = z.infer<typeof sourceSchema>;
export type ConceptImageReceipt = z.infer<typeof schema>;
const hash = (value: string | Uint8Array) => `sha256:${sha256HexOf(value)}`;
const label = "Concept image only. Not a drawing, measurement, or issued document.";
const unavailable = () => ({ state: "not_available" as const, label, detail: "The exact saved camera or image could not be verified." });

// A bounded PNG header and checksum over the entire supplied file. No decoding, rendering, or network access.
function imageFacts(bytes: Uint8Array) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || bytes.length > maxBytes || !signature.every((byte, i) => bytes[i] === byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) return null;
  const parsed = imageSchema.safeParse({ format: "png", bytes: bytes.length, width: view.getUint32(16), height: view.getUint32(20), sha256: hash(bytes) });
  return parsed.success ? parsed.data : null;
}

function cameraOf(element: BimElement | null | undefined, viewId: string) {
  if (element?.kind !== "view" || element.id !== viewId || element.deleted || element.viewType !== "three_d") return null;
  const camera = camera3dSchema.safeParse(element.props?.camera3d);
  const crop = cropBox3dSchema.safeParse(element.props?.cropBox3d);
  const projection = element.props?.projection ?? "perspective";
  return camera.success && crop.success && (projection === "perspective" || projection === "orthographic")
    ? { camera: camera.data, crop: crop.data, projection, cropEnabled: element.props?.cropView !== false }
    : null;
}

async function savedCamera(reader: Reader, source: ConceptImageSource) {
  const same = () => reader.confirmedModel()?.modelId === source.modelId;
  if (!same()) return null;
  const saved = await reader.request({ type: "state_at", revision: source.revision, ids: [source.viewId] });
  if (!same() || saved.type !== "state_at_result" || saved.revision !== source.revision || !Object.hasOwn(saved.elements, source.viewId)) return null;
  const camera = cameraOf(saved.elements[source.viewId], source.viewId);
  if (!camera) return null;
  const versions = await reader.request({ type: "version_list" });
  if (!same() || versions.type !== "versions" || source.revision > versions.head ||
    versions.versions.filter((v) => v.modelId === source.modelId && v.versionId === source.versionId && v.revision === source.revision).length !== 1) return null;
  return { camera, head: versions.head };
}

/** Associate supplied concept bytes with an exact saved native 3D view. Does not create, attest, upload, publish or open the image. */
export async function prepareConceptImageReceipt(reader: Reader, spec: ConceptImageSource, png: Uint8Array) {
  const source = sourceSchema.safeParse(spec);
  const image = imageFacts(png);
  if (!source.success || !image) return unavailable();
  try {
    const saved = await savedCamera(reader, source.data);
    if (!saved) return unavailable();
    const content = { format: "mutiny.concept-image.v1" as const, use: "concept_only" as const,
      source: source.data, image, cameraDigest: hash(canonicalJson(saved.camera)) };
    const receipt: ConceptImageReceipt = { ...content, digest: hash(canonicalJson(content)) };
    return { state: "prepared" as const, label, receipt, serialized: canonicalJson(receipt) + "\n" };
  } catch { return unavailable(); }
}

/** Recheck the file and source through existing history rights. A newer saved revision always marks concept imagery stale. */
export async function reviewConceptImageReceipt(reader: Reader, serialized: string, png: Uint8Array) {
  if (typeof serialized !== "string" || serialized.length > 3000) return unavailable();
  try {
    const parsed = schema.safeParse(JSON.parse(serialized));
    if (!parsed.success) return unavailable();
    const { digest: expected, ...content } = parsed.data;
    const image = imageFacts(png);
    if (!image || hash(canonicalJson(content)) !== expected || canonicalJson(image) !== canonicalJson(content.image)) return unavailable();
    const saved = await savedCamera(reader, content.source);
    if (!saved || hash(canonicalJson(saved.camera)) !== content.cameraDigest) return unavailable();
    const stale = saved.head > content.source.revision;
    return { state: stale ? "stale" as const : "same_revision" as const, label,
      detail: stale ? `Older concept image from revision ${content.source.revision}. The saved model is now at revision ${saved.head}.`
        : `Concept image associated with saved revision ${saved.head}.`,
      checkedRevision: saved.head, receipt: parsed.data };
  } catch { return unavailable(); }
}
