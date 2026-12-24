import type { AgentSession } from "@permitzip/bim-sync";
import { editResultBody, stringifyToolJson } from "../answers";
import { sessionBranchStart } from "../branches";
import { savedApplyKey } from "../caller";
import type { ToolResult } from "../host";

/**
 * The answer to an apply whose save is already in the model's history, or null.
 *
 * The ledger that answers a repeated apply lives in memory. After a restart the
 * same call runs again, and is refused because the model now holds its own
 * change. That refusal says nothing changed, which leads people to save twice.
 */
export async function savedEarlier(session: AgentSession, saveKey: string, baseRevision: number): Promise<ToolResult | null> {
  if (session.revision() <= baseRevision || typeof session.undoHistory !== "function") return null;
  const model = session.model();
  const read = await session.undoHistory(baseRevision + 1, { recent: true });
  if (!read.ok) return null;
  const key = savedApplyKey(saveKey, model.modelId, await sessionBranchStart(session));
  const saved = read.changesets.find((change) => change.idempotencyKey === key);
  if (!saved) return null;
  const changedIds = [...saved.elements.map(({ id }) => id), ...(saved.removedIds ?? [])];
  const body = editResultBody({ status: "saved", revision: saved.revision, rebased: false, changedIds }, model.modelId);
  return { content: [{ type: "text", text: stringifyToolJson({
    ...body,
    already_saved: true,
    message: `This apply had already saved, so nothing was saved again. ${String(body.message)}`,
    note: "The first answer is gone, so its check for new clashes and any file links aren't repeated here.",
  }) }] };
}
