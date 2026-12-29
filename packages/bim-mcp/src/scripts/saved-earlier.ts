import { z } from "zod";
import { savedChanges, type AgentSession } from "@permitzip/bim-sync";
import { editResultBody, stringifyToolJson } from "../answers";
import { sessionBranchStart } from "../branches";
import { savedApplyKey } from "../caller";
import type { ToolResult } from "../host";

/**
 * The answer to an apply whose save is already in the model's history, or null.
 *
 * The ledger that answers a repeated apply lives in memory. After a restart the
 * same call would run again, for as long as the first one took, and then be
 * refused because the model now holds its own change. That refusal says nothing
 * changed, which leads people to save twice.
 *
 * `branchStart` is where the branch's numbers started when it saved. It is part
 * of the key, so a save made before a rebase never matches the branch after it.
 */
export async function savedEarlier(session: AgentSession, saveKey: string, baseRevision: number): Promise<{ readonly result: ToolResult; readonly branchStart: string | null } | null> {
  if (session.revision() <= baseRevision || typeof session.undoHistory !== "function") return null;
  const model = session.model();
  const read = await session.undoHistory(baseRevision + 1, { recent: true });
  if (!read.ok) return null;
  const branchStart = await sessionBranchStart(session);
  const key = savedApplyKey(saveKey, model.modelId, branchStart);
  const saved = read.changesets.find((change) => change.idempotencyKey === key);
  if (!saved) return null;
  const body = editResultBody({ status: "saved", revision: saved.revision, rebased: saved.rebased, ...savedChanges(saved) }, model.modelId);
  return { branchStart, result: { content: [{ type: "text", text: stringifyToolJson({
    ...body,
    already_saved: true,
    message: `This apply had already saved, so nothing was saved again. ${String(body.message)}`,
    note: "The first answer is gone, so its check for new clashes isn't repeated here.",
  }) }] } };
}

/** How long to wait before each look for a save nobody confirmed: 15.5 s in all. A long apply has answered pending by then, and the same call reads what this finds. */
const LOOKS_MS = [0, 500, 1_000, 2_000, 4_000, 8_000] as const;

const CONFIRM_NEXT = "Call bim_apply_output again with exactly the same apply_with.args. It looks for this save first and never saves it twice: it answers saved with the revision if it landed, and otherwise tries again. Don't preview again or send the change another way until it answers.";

const answerBody = z.record(z.string(), z.unknown());

/** The answer's own fields when the server never said whether the edit saved, else null. */
function unconfirmed(result: ToolResult): Record<string, unknown> | null {
  const first = result.content[0];
  if (result.isError || first?.type !== "text" || !first.text.startsWith("{")) return null;
  try {
    const body = answerBody.safeParse(JSON.parse(first.text)).data;
    // A reviewed branch action isn't in the model's history, so there is nothing to look for.
    return body?.status === "not_saved_yet" && body.action_receipt === undefined ? body : null;
  } catch {
    return null;
  }
}

/**
 * The last word on an apply that didn't answer saved. `look` reads the model's history for it, and only a save found
 * there is reported as saved. When the server ran out of time to confirm, the save can still be on its way, so this looks
 * a few more times. If it doesn't show, the answer stays unconfirmed and says how to settle it.
 */
export async function confirmSave(result: ToolResult, look: () => Promise<ToolResult | null>, looksMs: readonly number[] = LOOKS_MS): Promise<ToolResult> {
  const body = unconfirmed(result);
  if (!body) return await look() ?? result;
  for (const waitMs of looksMs) {
    if (waitMs > 0) await new Promise((done) => setTimeout(done, waitMs));
    const saved = await look();
    if (saved) return saved;
  }
  return { ...result, content: [{ type: "text", text: stringifyToolJson({ ...body, save_confirmed: false, next: CONFIRM_NEXT }) }, ...result.content.slice(1)] };
}
