// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { canonicalBytes, payloadDigest } from "../authorship/canonical";

const name = z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f]+$/u);
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const documentKind = z.enum(["signed-original", "editable", "supplement", "template", "undefined"]);
const pin = z.object({ id: name, revision: name, sha256: digest }).strict();
const opened = z.enum(["complete", "truncated", "not-read"]);
const candidateKey = (s: string) => s.normalize("NFC").toLowerCase();
const file = z.object({
  pin, name, project: name, group: documentKind, codeHint: name.optional(),
  opened, signatureEvidence: digest.optional(),
}).strict();
const requirement = z.object({
  id: name, label: name, discipline: name, expectedKind: documentKind,
  candidateCode: name, expectedRevision: name.optional(),
}).strict();
const confirmation = z.object({ requirementId: name, pin, reviewedBy: name }).strict();
const intake = z.object({
  project: name, inventory: z.array(file).max(2000), requirements: z.array(requirement).max(500),
  confirmations: z.array(confirmation).max(500),
}).strict();
export type ProjectIntakeInput = z.input<typeof intake>;
export type ProjectDocumentPin = z.output<typeof pin>;

const exactly = (a: ProjectDocumentPin, b: ProjectDocumentPin) => a.id === b.id && a.revision === b.revision && a.sha256 === b.sha256;
function byId<T>(values: readonly T[], keyOf: (value: T) => string, group: string) {
  const map = new Map<string, T>();
  for (const value of values) {
    const key = keyOf(value);
    if (map.has(key)) throw new Error(`The intake repeats a ${group} ID.`);
    map.set(key, value);
  }
  return map;
}

/** Inventory and candidate matching only. Confirmations are supplied review claims, not signatures. */
export function projectIntakeBoard(input: unknown) {
  const supplied = intake.parse(input);
  const files = byId(supplied.inventory, (item) => item.pin.id, "document");
  const needs = byId(supplied.requirements, (row) => row.id, "requirement");
  const reviewed = byId(supplied.confirmations, (item) => item.requirementId, "confirmation");
  if ([...reviewed.keys()].some((id) => !needs.has(id))) throw new Error("A review confirmation names an unknown intake requirement.");
  const relevant = (item: z.output<typeof file>) => item.project === supplied.project || (item.project === "shared-reference" && item.group === "template");
  const permitted = (slot: z.output<typeof requirement>, item: z.output<typeof file>) => relevant(item) && item.group === slot.expectedKind
    && (slot.expectedRevision === undefined || item.pin.revision === slot.expectedRevision);
  const documents = supplied.inventory.map((item) => ({
    id: item.pin.id,
    category: relevant(item) ? item.group : "out-of-project" as const,
    signature: item.group === "signed-original" && item.signatureEvidence ? "evidence-supplied" as const : "not-established" as const,
    opened: item.opened,
    // Foreign names and digests do not pass through even to the board.
    ...(relevant(item) ? { name: item.name, revision: item.pin.revision } : {}),
  }));
  const requirements = supplied.requirements.map((slot) => {
    const review = reviewed.get(slot.id), selected = review ? files.get(review.pin.id) : undefined;
    const candidates = supplied.inventory.filter((item) => permitted(slot, item) && item.codeHint !== undefined
      && candidateKey(item.codeHint) === candidateKey(slot.candidateCode)).map((item) => item.pin);
    const accepted = selected && review && permitted(slot, selected) && exactly(selected.pin, review.pin);
    const status = accepted
      ? selected.opened !== "complete" ? "incomplete-read" as const
        : selected.group === "signed-original" && !selected.signatureEvidence ? "signature-evidence-missing" as const : "confirmed" as const
      : review ? "stale-review" as const : candidates.length ? "candidate" as const : "missing" as const;
    return { ...slot, status, candidates, confirmed: accepted ? review : null };
  });
  const body = { schema: "project-intake-board/v1" as const, project: supplied.project, documents, requirements };
  return { ...body, sha256: payloadDigest(canonicalBytes(body)) };
}

const fact = z.object({
  id: name, field: name, statement: name, discipline: name,
  basis: pin, visibility: z.enum(["internal", "discipline"]),
}).strict();
const brief = z.object({
  intake, discipline: name, scope: z.array(name).min(1).max(50),
  permission: z.enum(["read", "preview-and-ask", "review-existing"]),
  facts: z.array(fact).max(500), decisions: z.array(z.object({ id: name, label: name, ownerRole: name }).strict()).max(100),
  importedInstructions: opened,
}).strict();
export type PortableDisciplineBriefInput = z.input<typeof brief>;

/** Build the receiving discipline's brief using exact confirmed facts, not private or unread material. */
export function prepareDisciplineBrief(input: unknown) {
  const payload = brief.parse(input);
  const board = projectIntakeBoard(payload.intake);
  byId(payload.facts, (f) => f.id, "fact");
  byId(payload.decisions, (d) => d.id, "decision");
  const requirements = board.requirements.filter((r) => r.discipline === payload.discipline);
  if (!requirements.length) throw new Error("The requested discipline has no declared intake requirements.");
  const confirmed = requirements.filter((row) => row.status === "confirmed" && row.confirmed !== null).map((row) => ({
    id: row.id, label: row.label, source: row.confirmed!.pin, reviewedBy: row.confirmed!.reviewedBy,
  }));
  const missing = requirements.filter((row) => row.status !== "confirmed").map((row) => ({ id: row.id, label: row.label, state: row.status }));
  const eligible = payload.facts.filter((f) => f.discipline === payload.discipline && f.visibility === "discipline");
  const facts = eligible.filter((f) => confirmed.some((row) => exactly(row.source, f.basis)));
  const outstandingFacts = eligible.filter((f) => !confirmed.some((row) => exactly(row.source, f.basis))).map(({ id, field }) => ({ id, field }));
  const warnings = payload.importedInstructions === "complete" ? [] : [
    payload.importedInstructions === "truncated"
      ? "The imported instructions were truncated. Unseen instructions were not reviewed."
      : "No imported instructions were read. Confirm the instructions before proceeding.",
  ];
  const body = {
    schema: "portable-discipline-brief/v1" as const, discipline: payload.discipline, project: board.project,
    scope: payload.scope, permission: payload.permission, confirmed, facts, missing, outstandingFacts,
    decisions: payload.decisions, warnings, readiness: missing.length || outstandingFacts.length || warnings.length ? "needs-review" as const : "inputs-reviewed" as const,
  };
  return { ...body, sha256: payloadDigest(canonicalBytes(body)) };
}

/** Plain Markdown artifact; the original documents, internal values and other disciplines stay absent. */
export function disciplineBriefMarkdown(value: ReturnType<typeof prepareDisciplineBrief>): string {
  const escape = (text: string) => text.replace(/([\\`*_{}\[\]<>#!|])/gu, "\\$1");
  const list = (items: readonly string[]) => items.length ? items.map((item) => `- ${item}`) : ["- None recorded."];
  return [
    `# ${escape(value.discipline)} discipline brief`, "", `Project ${escape(value.project)} · ${value.readiness}`,
    "", "## Scope and permissions", "", ...list([...value.scope.map(escape), `Permission: ${value.permission}`]),
    "", "## Required source revisions", "", ...list(value.confirmed.map((s) => `${escape(s.label)} — ${escape(s.source.id)}, ${escape(s.source.revision)}, ${s.source.sha256}`)),
    "", "## Confirmed facts", "", ...list(value.facts.map((f) => `${escape(f.field)} — ${escape(f.statement)}`)),
    "", "## Missing or unreviewed", "", ...list([...value.missing.map((x) => `${escape(x.label)} — ${x.state}`),
      ...value.outstandingFacts.map((x) => `${escape(x.field)} — needs a confirmed source`), ...value.warnings.map(escape)]),
    "", "## Next decisions", "", ...list(value.decisions.map((d) => `${escape(d.label)} — ${escape(d.ownerRole)}`)),
    "", `Receipt ${value.sha256}`, "",
  ].join("\n");
}
