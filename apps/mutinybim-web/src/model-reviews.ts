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
export interface ModelReviewProvider {
  (target: ModelReviewTarget, contextVersion?: string): Promise<readonly ModelReview[]>;
  context?(target: ModelReviewTarget, selection?: ReviewSelection): Promise<ReviewContext>;
}

export class ReviewContextChanged extends Error {}

export interface ReviewSelection { readonly key: string; readonly version: string }
export interface ReviewContext {
  readonly version: string;
  readonly selected: string | null;
  readonly choices: readonly { readonly key: string; readonly name: string }[];
}

function opaque(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) throw new Error("Invalid review reference");
  return value;
}

export function parseReviewSelection(value: unknown): ReviewSelection {
  if (!value || typeof value !== "object" || !("key" in value) || !("version" in value) || Object.keys(value).length !== 2) {
    throw new Error("Choose a firm again");
  }
  return { key: opaque(value.key), version: opaque(value.version) };
}

export function parseReviewContext(value: unknown): ReviewContext {
  if (!value || typeof value !== "object" || !("version" in value) || !("selected" in value) ||
      !("choices" in value) || !Array.isArray(value.choices) || value.choices.length > 200) throw new Error("Invalid review context");
  const keys = new Set<string>();
  const names = new Set<string>();
  const choices = Array.from(value.choices, (item: unknown) => {
    if (!item || typeof item !== "object" || !("key" in item) || !("name" in item)) throw new Error("Invalid firm");
    const key = opaque(item.key);
    const name = text(item.name, 160);
    const label = name.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "").replace(/\s+/gu, " ").trim().toLowerCase();
    if (keys.has(key) || names.has(label)) throw new Error("Ambiguous firm");
    keys.add(key);
    names.add(label);
    return { key, name };
  });
  const selected = value.selected === null ? null : opaque(value.selected);
  if (selected !== null && !keys.has(selected)) throw new Error("Unknown firm");
  return { version: opaque(value.version), selected, choices };
}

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
