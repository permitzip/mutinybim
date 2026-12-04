// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";

export const audienceSchema = z.enum(["owner", "submission"]);
export type IssueAudience = z.infer<typeof audienceSchema>;
export const audienceCategorySchema = z.enum(["internal_note", "placeholder", "private_price", "client_detail", "old_supplier_code"]);
export const audienceRuleSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/),
  category: audienceCategorySchema,
  phrase: z.string().trim().min(2).max(200).refine((s) => !/\p{Cc}/u.test(s), "Use one literal phrase without control characters."),
  audiences: z.array(audienceSchema).min(1).max(2),
}).strict();
export type AudienceRule = z.infer<typeof audienceRuleSchema>;
export type AudienceFindingCode = z.infer<typeof audienceCategorySchema> |
  "hidden_sheet" | "unreviewed_metadata" | "embedded_file" | "unreadable" | "unsupported_surface" | "source_changed" | "source_missing";
export interface AudienceLocation {
  readonly artifactId: string;
  /** Name the line, page, cell or PDF object, without quoting the material. */
  readonly at: string;
}
export interface AudienceEvidence extends AudienceLocation { readonly text?: string; readonly observation?: AudienceFindingCode }
export interface AudienceFinding extends AudienceLocation { readonly code: AudienceFindingCode; readonly ruleId?: string }

const normalize = (s: string) => s.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
const markers = [
  ["internal_note", /\b(?:private|internal)(?:[ _-]+)notes?\s*[:=]/iu],
  ["placeholder", /(?:\[(?:todo|tbd|placeholder|insert[^\]]*)\]|\b(?:todo|tbd)\s*[:=])/iu],
  ["private_price", /\b(?:private|internal)(?:[ _-]+)(?:price|cost|rate)\s*[:=]/iu],
  ["client_detail", /\b(?:private[ _-]+client|client[ _-]+(?:address|contact|email|phone))\s*[:=]/iu],
  ["old_supplier_code", /\b(?:old|obsolete)(?:[ _-]+)supplier(?:[ _-]+)code\s*[:=]/iu],
] as const;

/** Assesses supplied observations, not authorization or an exhaustive scan. Never echoes matched text. */
export function assessAudienceIssue(audience: IssueAudience, rules: readonly AudienceRule[], included: readonly AudienceEvidence[]) {
  audienceSchema.parse(audience);
  if (rules.length > 100 || included.length > 100_000) throw new Error("Review fewer phrases or evidence observations.");
  const validated = rules.map((rule) => audienceRuleSchema.parse(rule));
  if (new Set(validated.map((rule) => rule.id)).size !== validated.length) throw new Error("Use unique public rule identifiers.");
  const active = validated.filter((rule) => rule.audiences.includes(audience)).map((rule) => ({ rule, phrase: normalize(rule.phrase) }));
  if (active.some(({ phrase }) => !phrase)) throw new Error("Review phrases need visible text.");
  const findings = new Map<string, AudienceFinding>();
  for (const evidence of included) {
    const { artifactId, at } = evidence;
    if (!artifactId || artifactId.length > 60 || !at || at.length > 200) throw new Error("A review observation needs an exact artifact and location.");
    const add = (code: AudienceFindingCode, ruleId?: string) => {
      const match = { artifactId, at, code, ...(ruleId === undefined ? {} : { ruleId }) };
      findings.set(JSON.stringify(match), match);
    };
    if (evidence.observation) add(evidence.observation);
    if (!evidence.text) continue;
    const text = normalize(evidence.text);
    for (const [kind, pattern] of markers) if (pattern.test(text)) add(kind);
    for (const { rule, phrase } of active) if (text.includes(phrase)) add(rule.category, rule.id);
  }
  return { status: findings.size ? "blocked" as const : "reviewable" as const, audience, findings: [...findings.values()] };
}
