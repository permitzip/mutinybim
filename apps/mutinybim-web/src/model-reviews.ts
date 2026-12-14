/** A read-only note published for exactly one model or working copy revision. */
export interface ModelReview {
  readonly title: string;
  readonly firm: string;
  readonly summary: string;
  readonly revision: number;
}

export interface ModelReviewTarget {
  readonly userId: string;
  /** Non-secret ID of this browser sign-in, never the cookie or a token hash. */
  readonly sessionId: string;
  readonly modelId: string;
  /** Bare copy ID, or null for Main. */
  readonly branch: string | null;
  readonly revision: number;
}

/** A review provider may withhold the entire result without revealing why. */
export class ReviewAccessDenied extends Error {}

/** The host checks model access. The provider checks which reviews this person may read. */
export type ModelReviewProvider = (target: ModelReviewTarget) => Promise<readonly ModelReview[]>;

function text(value: unknown, limit: number): string {
  if (typeof value !== "string" || value.length > limit || /[\p{Cc}\p{Cf}]/u.test(value)) {
    throw new Error("Invalid review text");
  }
  const visible = value.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "").trim();
  if (!visible || /[a-f0-9]{8}(?:-?[a-f0-9]{4}){3}-?[a-f0-9]{12}/i.test(visible)) {
    throw new Error("Invalid review text");
  }
  return value.trim();
}

/** Shared by the browser and server. Never forward extra provider fields. */
export function parseModelReviews(value: unknown): readonly ModelReview[] {
  if (!Array.isArray(value) || value.length > 50) throw new Error("Invalid review list");
  return Array.from(value, (item: unknown) => {
    if (!item || typeof item !== "object" || !("title" in item) || !("firm" in item) ||
        !("summary" in item) || !("revision" in item) || typeof item.revision !== "number" ||
        !Number.isSafeInteger(item.revision) || item.revision < 0) throw new Error("Invalid review");
    return {
      title: text(item.title, 160), firm: text(item.firm, 160), summary: text(item.summary, 2000),
      revision: item.revision,
    };
  });
}
