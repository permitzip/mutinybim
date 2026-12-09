import { canonicalJson, sha256HexOf } from "@permitzip/bim-kernel";
import { z } from "zod";
import type { SyncClient } from "../client";
import { reviewConceptImageReceipt } from "./concept-image-receipt";

type Reader = Pick<SyncClient, "confirmedModel" | "request">;
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const pixel = z.strictObject({ x: z.number().int().min(0).max(16_383), y: z.number().int().min(0).max(16_383) });
const intent = z.enum(["comment", "request_native_review"]);
const text = z.string().trim().min(1).max(600);
const input = z.strictObject({ pixel, intent, text });
const anchor = z.strictObject({ kind: z.literal("concept_pixel"), imageReceiptDigest: digest, pixel });
const body = z.strictObject({ format: z.literal("mutiny.concept-pixel-feedback.v1"), anchor, intent, text });
const schema = body.extend({ digest });
const tag = (value: unknown) => `sha256:${sha256HexOf(canonicalJson(value))}`;
const no = (reason: string) => ({ state: "not_available" as const, reason });
const label = "Concept image feedback only. This is not a native element or drawing location.";

export type ConceptPixelFeedbackDraft = z.infer<typeof input>;
export type ConceptPixelFeedback = z.infer<typeof schema>;

function reviewLabel(type: ConceptPixelFeedback["intent"], historical: boolean) {
  if (type === "comment") return { state: "comment_only" as const };
  if (historical) return { state: "historical_request" as const, detail: "This request belongs to the older concept image, not the current model." };
  return { state: "needs_native_selection" as const, detail: "Select a current native element or sheet region separately before asking for a model edit." };
}

/** Prepare caller-owned feedback on a checked image. Does not write a model question, note, author identity or approval. */
export async function prepareConceptPixelFeedback(reader: Reader, imageReceipt: string, png: Uint8Array, draft: ConceptPixelFeedbackDraft) {
  const parsed = input.safeParse(draft);
  if (!parsed.success) return no("Enter brief feedback and choose a pixel in the original image.");
  const image = await reviewConceptImageReceipt(reader, imageReceipt, png);
  if (image.state !== "same_revision") return no("Review the current concept image before placing new feedback.");
  const { width, height } = image.receipt.image;
  const { pixel, intent, text } = parsed.data;
  if (pixel.x >= width || pixel.y >= height) return no("The selected pixel is outside the original concept image.");
  const details = { format: "mutiny.concept-pixel-feedback.v1" as const,
    anchor: { kind: "concept_pixel" as const, imageReceiptDigest: image.receipt.digest, pixel }, intent, text };
  const feedback: ConceptPixelFeedback = { ...details, digest: tag(details) };
  return { state: "prepared" as const, label, serialized: canonicalJson(feedback) + "\n", feedback };
}

/** Read the original marker only. There is deliberately no re-anchor or conversion to a model edit. */
export async function readConceptPixelFeedback(reader: Reader, imageReceipt: string, png: Uint8Array, serialized: string) {
  if (typeof serialized !== "string" || serialized.length > 5000) return no("The concept feedback could not be read.");
  try {
    const parsed = schema.safeParse(JSON.parse(serialized));
    if (!parsed.success) return no("The concept feedback could not be read.");
    const { digest: expected, ...contents } = parsed.data;
    if (expected !== tag(contents)) return no("The concept feedback no longer matches its saved record.");
    const image = await reviewConceptImageReceipt(reader, imageReceipt, png);
    if (image.state === "not_available") return no("The exact source image is not available on this connection.");
    const { width, height } = image.receipt.image;
    const { anchor } = parsed.data;
    if (anchor.imageReceiptDigest !== image.receipt.digest || anchor.pixel.x >= width || anchor.pixel.y >= height) {
      return no("This feedback belongs to a different exact saved concept image.");
    }
    const historical = image.state === "stale";
    const marker = { over: "original_image_only" as const, xFraction: (anchor.pixel.x + 0.5) / width, yFraction: (anchor.pixel.y + 0.5) / height };
    return { state: historical ? "historical" as const : "read" as const, label, feedback: parsed.data,
      marker, review: reviewLabel(parsed.data.intent, historical), detail: image.detail };
  } catch { return no("The concept feedback could not be read."); }
}
