// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import type { Sheet } from "../types";

const safeText = (n: number) => z.string().trim().min(1).max(n).refine((s) => !/\p{Cc}/u.test(s), "Use one printable field value.");
export const titleReviewFields = ["project_name", "project_number", "contract_number", "engineer_name", "checked_by", "seal_statement"] as const;
export type TitleReviewField = typeof titleReviewFields[number];
const role = z.enum(["engineer_name", "checked_by", "seal_statement"]);
export const signatureFieldPolicySchema = z.discriminatedUnion("expectation", [
  z.object({ field: role, expectation: z.literal("required") }).strict(),
  z.object({ field: role, expectation: z.literal("not_applicable"), reason: safeText(180) }).strict(),
]);

export const reviewedTitleProfileSchema = z.object({
  status: z.literal("reviewed"),
  source: z.object({ id: safeText(60), digest: z.string().regex(/^sha256:[a-f0-9]{64}$/) }).strict(),
  projectName: safeText(100),
  projectNumber: z.object({ kind: z.literal("project_number"), value: safeText(48) }).strict(),
  contractNumber: z.object({ kind: z.literal("contract_number"), value: safeText(48) }).strict(),
  disciplines: z.array(z.object({ discipline: z.string().regex(/^[a-z][a-z0-9_-]{0,62}$/),
    signatures: z.array(signatureFieldPolicySchema).min(1).max(3) }).strict()).min(1).max(20),
}).strict().superRefine(({ disciplines }, ctx) => {
  if (new Set(disciplines.map((d) => d.discipline)).size !== disciplines.length ||
    disciplines.some(({ signatures }) => new Set(signatures.map((s) => s.field)).size !== signatures.length)) {
    ctx.addIssue({ code: "custom", message: "Give each discipline and physical signature field one reviewed rule." });
  }
});
export type ReviewedTitleProfile = z.infer<typeof reviewedTitleProfileSchema>;

export interface TitleFieldObservation {
  /** No observation (omitted) is different from a reviewed blank value cell (empty string). */
  readonly field: TitleReviewField;
  readonly text: string;
}

const compare = (text: string) => text.normalize("NFC").trim().replace(/\s+/gu, " ").toUpperCase();
const notAName = (text: string) => /^(?:[-–—]+|TBD|TODO|N\/?A|NONE|UNASSIGNED|UNSIGNED|NOT ISSUED)$/i.test(text);
type FieldOutcome = "match" | "mismatch" | "unobserved" | "required_blank" | "required_text_present" | "exception_blank" | "unexpected_text";
type TitleFieldCheck = { readonly field: TitleReviewField; readonly status: FieldOutcome; readonly reason?: string };

/** Read-only text comparison. A visible field is not a verified signature or an authorization. */
export function reviewTitleBlockFields(profile: ReviewedTitleProfile, discipline: string, observations: readonly TitleFieldObservation[]) {
  const basis = reviewedTitleProfileSchema.parse(profile);
  const assignment = basis.disciplines.find((entry) => entry.discipline === discipline);
  if (!assignment) return { status: "unresolved_assignment" as const, discipline, source: basis.source, fields: [] as TitleFieldCheck[] };
  const names = new Map<TitleReviewField, string>();
  if (observations.length > titleReviewFields.length) throw new Error("Observe each named title-block value cell once.");
  for (const { field, text } of observations) {
    if (!titleReviewFields.includes(field) || names.has(field) || text.length > 2000) throw new Error("Observe each named title-block value cell once.");
    names.set(field, compare(text));
  }
  const exact = (field: TitleReviewField, expected: string): TitleFieldCheck => ({ field,
    status: !names.has(field) ? "unobserved" : names.get(field) === compare(expected) ? "match" : "mismatch" });
  const fields: TitleFieldCheck[] = [
    exact("project_name", basis.projectName), exact("project_number", basis.projectNumber.value), exact("contract_number", basis.contractNumber.value),
  ];
  for (const policy of assignment.signatures) {
    const value = names.get(policy.field);
    if (value === undefined) { fields.push({ field: policy.field, status: "unobserved" }); continue; }
    if (policy.expectation === "required") fields.push({ field: policy.field, status: !value || notAName(value) ? "required_blank" : "required_text_present" });
    else fields.push({ field: policy.field, status: value ? "unexpected_text" : "exception_blank", reason: policy.reason });
  }
  return { status: fields.every(({ status }) => ["match", "required_text_present", "exception_blank"].includes(status)) ? "matches_reviewed_fields" as const : "needs_review" as const,
    discipline, source: basis.source, fields };
}

/** Values for selected native draft sheets, covers and indices. Never sets a person's name, stamp or seal statement. */
export function reviewedDraftTitleFields(sheet: Sheet, profile: ReviewedTitleProfile): Readonly<Record<string, string>> {
  const basis = reviewedTitleProfileSchema.parse(profile);
  if (sheet.deleted || sheet.props?.revisions?.length) throw new Error("Use a new unissued draft sheet. This binding does not update a sheet with a revision record.");
  if (!basis.disciplines.some((d) => d.discipline === sheet.props?.discipline)) throw new Error("Select the sheet's exact reviewed discipline assignment.");
  if (sheet.props?.titleBlockRow && !sheet.props.titleBlockRow.definition.slots.some((slot) => slot.kind === "sheet_data")) {
    throw new Error("Choose a title-block layout with a sheet data slot for the contract number.");
  }
  return { project_name: basis.projectName, project_number: basis.projectNumber.value, contract_number: basis.contractNumber.value };
}
