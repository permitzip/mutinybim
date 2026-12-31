// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { reconciliationSelection } from "@permitzip/bim-script";
import { agentOnBehalfOf } from "@permitzip/bim-sync";
import { planReconciliation, projectModelForAudience, reconciliationImpact, type Actor } from "@permitzip/bim-kernel";
import { stageReconciliation } from "@permitzip/bim-sync/import-land";
import { forkOrigin } from "./fork-permissions";
import type { Db } from "./db";
import type { WebModels } from "./web-storage";

export const reconcileRequest = reconciliationSelection.extend({
  expectedOrigin: z.strictObject({ modelId: z.string(), revision: z.int().nonnegative() }).nullable().optional(),
});

/** A grant to read or edit a model alone does not confer permission to retain its contents. */
export function reconciliationRole(source?: string | null, destination?: string | null) {
  if (destination !== "owner" && destination !== "edit") return null;
  if (source === "edit") return "preview";
  return source === "owner" ? destination : null;
}

type RecheckRole = () => Promise<ReturnType<typeof reconciliationRole>>;
export const previewOnly = "Shared edit access allows comparison only. Use a source you own to create a branch.";

export async function reconcileModels(models: WebModels, db: Db, actor: Actor, destination: string, request: z.infer<typeof reconcileRequest>,
  permission: RecheckRole) {
  const prepared = await prepareReconciliation(models, db, actor, destination, request, permission);
  if (request.name) return { branch: (await prepared.stage()).branchId };
  return prepared.review;
}

export function hostedReconciliation(models: WebModels, db: Db, allow: (user: string) => boolean) {
  return { prepare: prepareReconciliation.bind(undefined, models, db), allow };
}

/** Both the browser and hosted scripts stage only the plan computed under the live host grant. */
async function prepareReconciliation(models: WebModels, db: Db, actor: Actor, destination: string, request: z.infer<typeof reconcileRequest>,
  permission: RecheckRole) {
  const reader = actor.kind === "agent" ? agentOnBehalfOf(actor.id) ?? actor.id : actor.id;
  const role = await permission();
  if (!role || !models.importLandDeps || destination === request.source) throw Error("Choose different models you can edit.");
  const main = await models.head(destination);
  if (request.destination !== undefined && request.destination !== main.revision) throw Error("Main changed. Compare again.");
  const result = models.readRevision ? await models.readRevision(request.source, null, request.revision, reader)
    : { model: await models.head(request.source) };
  if (typeof result === "string" || result.model.modelId !== request.source || (request.revision !== null && result.model.revision !== request.revision))
    throw Error("That source revision is unavailable.");
  const source = projectModelForAudience(result.model);
  // Only a recipient's own r0 can stand for another model. Subsequent edits
  // have a separate history even if the copy retains its original object IDs.
  const readOrigin = async () => {
    if (role === "preview" || source.revision !== 0) return null;
    const pin = await forkOrigin(db, reader, request.source);
    return pin?.modelId === destination ? null : pin;
  };
  const upstream = await readOrigin();
  const expected = request.expectedOrigin;
  if (expected !== undefined && (expected?.modelId !== upstream?.modelId || expected?.revision !== upstream?.revision))
    throw Error("The upstream relationship changed. Compare again.");
  const recheck = async () => {
    if (await permission() !== role || (await models.head(destination)).revision !== main.revision)
      return "Access or Main changed. Compare again.";
    const current = await readOrigin();
    return current?.modelId !== upstream?.modelId || current?.revision !== upstream?.revision
      ? "The upstream relationship changed. Compare again." : null;
  };
  if (await recheck()) throw Error("Access or Main changed. Compare again.");
  const plan = planReconciliation(projectModelForAudience(main), source, request.choices, upstream ?? undefined);
  const canStage = role === "owner" || role === "edit";
  const stage = async () => {
    if (!canStage) throw Error(previewOnly);
    if (!request.name || !models.importLandDeps || request.destination === undefined || request.revision === null)
      throw Error("Preview an exact revision first.");
    return stageReconciliation(models.importLandDeps(destination), {
      main, plan, actor, name: request.name, sourceRevision: upstream?.revision ?? source.revision, recheck, managerRequired: role !== "owner",
    });
  };

  const branches: string[] = [];
  const branchImpacts = [];
  const checkBranches = plan.changes.length > 0 && !plan.missing.length;
  let branchCheck = checkBranches ? "unavailable" : plan.missing.length ? "missing dependencies" : "no adoption";
  if (checkBranches && models.exportTargets) {
    const targets = await models.exportTargets(destination, reader);
    const open = targets.branches.filter(b => b.state === "open");
    for (const branch of open.slice(0, 12)) {
      const admitted = () => models.copyAdmission(destination, branch.modelId, reader, true);
      if (!await admitted()) continue;
      const other = await models.headFor(destination, branch.modelId);
      if (!other) continue;
      const projected = projectModelForAudience(other);
      const counts = new Map<string, number>();
      const affected = reconciliationImpact(projected, plan.changes).map(({ id, nearby }) => {
        const element = projected.elements[id];
        if (!element) throw Error("Cannot verify branch impacts. Compare again.");
        const kind = element.kind;
        counts.set(kind, (counts.get(kind) ?? 0) + 1);
        return { id, kind, nearby };
      });
      const impacts = counts.size ? "Check references and objects within 600 mm in plan · " +
        [...counts].map(([kind, n]) => n + " " + kind).join(", ") : "No references or nearby objects found. Check clearances.";
      if (!await admitted()) continue;
      branches.push(branch.name + " · r" + other.revision + " · " + impacts);
      branchImpacts.push({ branchId: branch.branchId, name: branch.name, revision: other.revision,
        total: affected.length, nearby: affected.filter(hit => hit.nearby).length,
        byKind: Object.fromEntries(counts), sample: affected.slice(0, 20), truncated: affected.length > 20 });
    }
    branchCheck = branchImpacts.length === open.length ? "checked" : "partial";
    if (open.length > 12) branches.push("Additional branches have not been checked.");
  }
  if (await recheck()) throw Error("Access or Main changed. Compare again.");
  const review = { upstream, canStage, revision: source.revision, destination: main.revision, rows: plan.rows, problems: plan.problems,
    missing: plan.missing, removed: plan.removed, branches, branchCheck, branchImpacts, records: plan.writes.map(w => w.record) };
  const creates = plan.writes.filter(w => !main.elements[w.elementId]).length;
  return { review, stage, role, connections: plan.add, changes: { creates, edits: plan.writes.length - creates, deletes: 0 } };
}
