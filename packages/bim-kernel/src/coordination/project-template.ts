// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { canonicalBytes, payloadDigest } from "../authorship/canonical";

const id = z.string().regex(/^[a-z][a-z0-9]*(?:[-._][a-z0-9]+)*$/).max(64);
const name = z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f]+$/u);
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const number = z.string().regex(/^[A-Z0-9]+(?:[.-][A-Z0-9]+)*$/).max(32);
const unsafeWindowsSegment = /^(?:con|nul|aux|prn|com[1-9]|lpt[1-9])(?:\.|$)/i;
const path = z.string().max(512).refine((value) => value.split("/").every((part) =>
  /^[a-z0-9][a-z0-9._-]{0,62}$/i.test(part) && !part.endsWith(".") && !unsafeWindowsSegment.test(part)), "Use a portable relative folder path.");

const methodRef = z.object({
  scope: z.literal("shared-method"), key: id, revision: id, sha256: digest,
}).strict();
const phase = z.object({ id, name, number }).strict();
const discipline = z.object({ id, name, optional: z.boolean() }).strict();
const folder = z.object({ id, path, phaseId: id, disciplineId: id.nullable() }).strict();
const deliverable = z.object({
  id, number, phaseId: id, disciplineId: id.nullable(), folderId: id,
  kind: z.enum(["drawing", "calculation", "report", "editable", "model", "register"]),
  review: z.enum(["required", "independent", "not-required"]),
}).strict();
const template = z.object({
  scope: z.literal("reference-template"), key: id, revision: id, name,
  methodRefs: z.array(methodRef).max(100),
  phases: z.array(phase).min(1).max(30), disciplines: z.array(discipline).min(1).max(32),
  folders: z.array(folder).min(1).max(300), deliverables: z.array(deliverable).min(1).max(1000),
  policy: z.object({ originalHandling: z.enum(["link-original", "retain-immutable-copy"]),
    modelWrites: z.literal("preview-and-approve"), publishing: z.literal("manual-approval"),
    draftDistribution: z.enum(["internal", "by-audience"]),
  }).strict(),
}).strict();

export type ProjectReferenceTemplate = z.input<typeof template>;
export type SealedProjectTemplate = {
  readonly schema: "project-reference-template/v1";
  readonly template: z.output<typeof template>;
  readonly sha256: string;
};

function unique<T>(group: readonly T[], keyOf: (item: T) => string, label: string) {
  const found = new Map<string, T>();
  for (const item of group) {
    const key = keyOf(item);
    if (found.has(key)) throw new Error(`The project template repeats ${label} ${key}.`);
    found.set(key, item);
  }
  return found;
}

/**
 * Validate only the explicit reusable shape. Unrecognized fields are refused rather than
 * serialized into the template. Shared methods contribute exact references, not their data.
 */
export function sealProjectTemplate(input: unknown): SealedProjectTemplate {
  const model = template.parse(input);
  const phases = unique(model.phases, (p) => p.id, "phase");
  unique(model.phases, (p) => p.number, "phase number");
  const disciplines = unique(model.disciplines, (d) => d.id, "discipline");
  const folders = unique(model.folders, (f) => f.id, "folder id");
  const paths = unique(model.folders, (f) => f.path.toLowerCase(), "folder path");
  unique(model.deliverables, (d) => d.id, "deliverable id");
  unique(model.deliverables, (d) => d.number, "deliverable number");
  unique(model.methodRefs, (ref) => ref.key, "shared method");
  for (const f of model.folders) {
    if (!phases.has(f.phaseId) || (f.disciplineId !== null && !disciplines.has(f.disciplineId))) throw new Error(`Folder ${f.id} names an unknown phase or discipline.`);
    const parts = f.path.toLowerCase().split("/");
    for (let depth = 1; depth < parts.length; depth++) {
      const parent = paths.get(parts.slice(0, depth).join("/"));
      if (!parent || parent.phaseId !== f.phaseId || (parent.disciplineId !== null && parent.disciplineId !== f.disciplineId)) {
        throw new Error(`Folder ${f.id} needs declared ancestors in the same phase and permitted discipline.`);
      }
    }
  }
  for (const d of model.deliverables) {
    const where = folders.get(d.folderId);
    if (!where || where.phaseId !== d.phaseId || where.disciplineId !== d.disciplineId) throw new Error(`Deliverable ${d.id} is not in its declared phase and discipline folder.`);
  }
  const body = { schema: "project-reference-template/v1" as const, template: model };
  return { ...body, sha256: payloadDigest(canonicalBytes(body)) };
}

const sealed = z.object({ schema: z.literal("project-reference-template/v1"), template, sha256: digest }).strict();

function verifyReference(input: unknown): SealedProjectTemplate {
  const received = sealed.parse(input);
  const recreated = sealProjectTemplate(received.template);
  if (recreated.sha256 !== received.sha256) throw new Error("The reference template no longer matches the approved template digest.");
  return recreated;
}

/** Reuse the retained reference only, never extract values, geometry or credentials from the editing workspace. */
export function exportProjectReference(workspace: unknown): SealedProjectTemplate {
  const referenceEnvelope = z.object({ scope: z.literal("project-workspace/v1"), referenceTemplate: sealed }).strip().parse(workspace);
  return verifyReference(referenceEnvelope.referenceTemplate);
}

export function instantiateProjectTemplate(input: unknown) {
  const parsed = z.object({ template: sealed, projectId: id, enableOptional: z.array(id).max(32) }).strict().parse(input);
  const referenceTemplate = verifyReference(parsed.template);
  const basis = referenceTemplate.template;
  const enabled = new Set(parsed.enableOptional);
  const optional = new Set(basis.disciplines.filter((d) => d.optional).map((d) => d.id));
  if (enabled.size !== parsed.enableOptional.length || [...enabled].some((d) => !optional.has(d))) throw new Error("Select distinct optional disciplines declared by the reference template.");
  const active = (d: string | null) => d === null || !optional.has(d) || enabled.has(d);
  return {
    scope: "project-workspace/v1" as const, projectId: parsed.projectId, referenceTemplate,
    phases: basis.phases, methodRefs: basis.methodRefs, policy: basis.policy,
    disciplines: basis.disciplines.map((d) => ({ ...d, active: active(d.id) })),
    folders: basis.folders.filter((f) => active(f.disciplineId)),
    deliverables: basis.deliverables.map((d) => ({
      ...d, state: active(d.disciplineId) ? "expected" as const : "reserved-disabled" as const,
    })),
    liveEvidence: [] as readonly never[], history: [] as readonly never[], values: {} as Readonly<Record<string, never>>,
  };
}
