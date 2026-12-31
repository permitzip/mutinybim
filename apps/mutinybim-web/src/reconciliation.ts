// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { planReconciliation, projectModelForAudience, reconciliationImpact, type Actor } from "@permitzip/bim-kernel";
import { stageReconciliation } from "@permitzip/bim-sync/import-land";
import type { WebModels } from "./web-storage";

const id = z.string().min(1).max(200);
export const reconcileRequest = z.strictObject({
  source: z.string().regex(/^[a-z0-9-]+$/), revision: z.int().nonnegative().nullable(),
  destination: z.int().nonnegative().optional(), name: z.string().trim().min(1).max(72).optional(),
  choices: z.array(z.strictObject({ id, action: z.enum(["adopt", "keep", "defer"]), target: id.nullable().optional() })).max(2000),
});

export async function reconcileModels(models: WebModels, actor: Actor, destination: string, request: z.infer<typeof reconcileRequest>,
  permission: () => Promise<"owner" | "edit" | null>) {
  const role = await permission();
  if (!role || !models.importLandDeps || destination === request.source) throw Error("Choose a source you can export and a different destination you can edit.");
  const main = await models.head(destination);
  if (request.destination !== undefined && request.destination !== main.revision) throw Error("Main changed. Compare again.");
  const result = models.readRevision ? await models.readRevision(request.source, null, request.revision, actor.id)
    : { model: await models.head(request.source) };
  if (typeof result === "string" || (request.revision !== null && result.model.revision !== request.revision))
    throw Error("That source revision is unavailable.");
  const source = projectModelForAudience(result.model);
  const recheck = async () => (await permission()) !== role || (await models.head(destination)).revision !== main.revision
    ? "Access or Main changed. Compare again." : null;
  if (await recheck()) throw Error("Access or Main changed. Compare again.");
  const plan = planReconciliation(projectModelForAudience(main), source, request.choices);
  if (request.name) {
    if (request.destination === undefined || request.revision === null) throw Error("Preview an exact revision first.");
    const branch = await stageReconciliation(models.importLandDeps(destination), {
      main, plan, actor, name: request.name, sourceRevision: source.revision, recheck, managerRequired: role !== "owner",
    });
    return { branch: branch.branchId };
  }

  const branches: string[] = [];
  if (plan.changes.length && !plan.missing.length && models.exportTargets) {
    const targets = await models.exportTargets(destination, actor.id);
    for (const branch of targets.branches.filter(b => b.state === "open").slice(0, 12)) {
      const admitted = () => models.copyAdmission(destination, branch.modelId, actor.id, true);
      if (!await admitted()) continue;
      const other = await models.headFor(destination, branch.modelId);
      if (!other) continue;
      const counts = new Map<string, number>();
      for (const hit of reconciliationImpact(projectModelForAudience(other), plan.changes)) {
        const kind = other.elements[hit.id]?.kind;
        if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
      }
      const impacts = counts.size ? "Check references and objects within 600 mm in plan · " +
        [...counts].map(([kind, n]) => n + " " + kind).join(", ") : "No references or nearby objects found. Check clearances.";
      if (await admitted()) branches.push(branch.name + " · r" + other.revision + " · " + impacts);
    }
    if (targets.branches.filter(b => b.state === "open").length > 12) branches.push("Additional branches have not been checked.");
  }
  if (await recheck()) throw Error("Access or Main changed. Compare again.");
  return { revision: source.revision, destination: main.revision, rows: plan.rows, problems: plan.problems,
    missing: plan.missing, removed: plan.removed, branches, records: plan.writes.map(w => w.record) };
}
