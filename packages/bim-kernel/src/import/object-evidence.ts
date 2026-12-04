import type { ImportObjectEvidenceRow } from "./types";

/** Per outcome, so a long list of conversions can't crowd the other reasons out of a receipt. */
export const IMPORT_OBJECT_EVIDENCE_PER_OUTCOME = 60;

/** Bound text added to the report. Never truncate an identifier and present it as the original. */
export function evidenceText(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

/** Uses the identifier unchanged even for a nonstandard source. Very long identifiers are counted but not shown. */
export function recordImportObjectEvidence<T extends ImportObjectEvidenceRow>(rows: T[], identity: Pick<T, "sourceId" | "entity" | "name">, result: Omit<T, "sourceId" | "entity" | "name">): void {
  if (rows.length >= IMPORT_OBJECT_EVIDENCE_PER_OUTCOME || identity.sourceId.length > 128) return;
  rows.push({
    ...result,
    sourceId: identity.sourceId,
    entity: evidenceText(identity.entity, 120),
    name: identity.name === null ? null : evidenceText(identity.name, 120),
    ...("reason" in result && typeof result.reason === "string" ? { reason: evidenceText(result.reason, 360) } : {}),
  } as T);
}
