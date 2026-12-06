import { canonicalJson, sha256HexOf } from "@permitzip/bim-kernel";
import { z } from "zod";
import type { SpaceRegionLayout, SpaceRegionLayoutReport } from "./kit-building";

export const SPACE_ANCHOR_PATTERNS = ["edges-and-center", "corners-only", "center-cross"] as const;
export type SpaceAnchorPattern = (typeof SPACE_ANCHOR_PATTERNS)[number];

const definition = z.strictObject({
  version: z.literal(1),
  engine: z.literal("rectangular-anchors-v1"),
  anchorPattern: z.enum(SPACE_ANCHOR_PATTERNS),
  minimumRetainedSpaces: z.number().int().min(0).max(16),
});
const body = z.strictObject({ format: z.literal("mutiny.room-placement-family.v1"), definition });
const capsule = body.extend({ digest: z.string().regex(/^sha256:[0-9a-f]{64}$/) });
const hash = (value: unknown) => `sha256:${sha256HexOf(canonicalJson(value))}`;
const refusal = (reason: string) => ({ state: "refused" as const, reason });
export type PortableSpaceFamily = z.infer<typeof definition>;
type Capsule = z.infer<typeof capsule>;
type Refusal = ReturnType<typeof refusal>;
export type SpaceFamilyExport = { readonly state: "exported"; readonly digest: string; readonly serialized: string } | Refusal;
export type SpaceFamilyRead = ({ readonly state: "read" } & Capsule) | Refusal;
export interface SpaceFamilyLayout {
  readonly serialized: string;
  readonly target: Pick<SpaceRegionLayout, "levelId" | "region" | "moveSpaceId" | "keepSpaceIds">;
  /** A target-specific token from this family review. Never stored in the portable file. */
  readonly stage?: { readonly id: string; readonly applicationDigest: string };
}
export type SpaceFamilyLayoutReport =
  | { readonly state: "refused"; readonly reason: string; readonly elementIds: readonly string[] }
  | { readonly state: "reviewed" | "staged"; readonly familyDigest: string; readonly applicationDigest: string;
    readonly layout: Exclude<SpaceRegionLayoutReport, { state: "refused" }> };

export function packSpaceFamily(input: PortableSpaceFamily): SpaceFamilyExport {
  const validated = definition.safeParse(input);
  if (!validated.success) return refusal("A portable family contains only its supported version, engine, anchor pattern and retained-space count.");
  const content = { format: "mutiny.room-placement-family.v1" as const, definition: validated.data };
  const digest = hash(content);
  return { state: "exported", digest, serialized: canonicalJson({ ...content, digest }) + "\n" };
}

/** Reopen a versioned placement policy only. This cannot recover a source model, approval or edit. */
export function readSpaceFamily(serialized: string): SpaceFamilyRead {
  if (typeof serialized === "string" && serialized.length <= 1024) {
    try {
      const parsed = capsule.safeParse(JSON.parse(serialized));
      if (parsed.success) {
        const { digest, ...content } = parsed.data;
        if (hash(content) === digest) return { state: "read", ...parsed.data };
      }
    } catch { /* Treat corrupt or incompatible content as an ordinary refusal. */ }
  }
  return refusal("The portable room-placement family is invalid, changed or from an unsupported version.");
}

export function spaceFamilyApplicationDigest(familyDigest: string, layoutDigest: string): string {
  return hash(["room-placement-family-application-v1", familyDigest, layoutDigest]);
}
