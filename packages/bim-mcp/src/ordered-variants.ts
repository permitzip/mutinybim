import { parseBranchModelId } from "@permitzip/bim-kernel";
import type { ScriptReads } from "@permitzip/bim-library";
import { readOrderedVariantPrefix } from "@permitzip/bim-sync";
import { NO_AREA } from "./area";
import type { ModelAccess } from "./host";

/** Resolve copies only relative to the admitted model, using this caller's access each time. */
export async function readOrderedVariants(host: Pick<ModelAccess, "withModel">, extra: unknown, projectId: string, current: string,
  declared: NonNullable<ScriptReads["orderedVariants"]>) {
  const modelId = parseBranchModelId(current)?.baseModelId ?? current;
  const review = await readOrderedVariantPrefix((id, work) =>
    host.withModel(extra, { project_id: projectId, model_id: id, level: NO_AREA, ...(id === modelId ? { branch: "main" } : {}) }, async (session) =>
      work({
        confirmedModel: () => { session.requireOpen(); return session.model(); },
        request: (message) => session.request(message),
        lineageRequest: (message) => session.lineageRequest(message),
      })), { ...declared, modelId });
  // Return no cross-copy metadata or connection errors to a script.
  return review.state === "verified_prefix" ? { state: review.state, purpose: review.purpose } : review;
}
