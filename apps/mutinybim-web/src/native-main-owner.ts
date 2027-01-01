// SPDX-License-Identifier: Apache-2.0
import { parseBranchModelId } from "@permitzip/bim-kernel";
import type { WebStore } from "./db";
import { isLinkedAlias } from "./linked-alias";

export class ModelAccessRefusal extends Error {
  constructor(readonly status: number, readonly words: string) { super(words); }
}

/** The confirmed account is read from the native store, never from a script value. */
export async function confirmedModelAccessAccount(db: Pick<WebStore, "userById">, personId: string) {
  const account = await db.userById(personId);
  if (account?.id !== personId || !account.email_confirmed_at) {
    throw new ModelAccessRefusal(403, "Confirm your email first.");
  }
  return account;
}

/** Native personal Main ownership, not a shared edit role, linked alias,
 * template, proposal or model merely named by a caller. */
export async function requireOwnedNativeMain(db: Pick<WebStore, "accessTo">, personId: string, modelId: string) {
  const unavailable = new ModelAccessRefusal(403, "Choose a Main model you own.");
  if (modelId === "new" || parseBranchModelId(modelId) || isLinkedAlias(modelId)) throw unavailable;
  const access = await db.accessTo(personId, modelId);
  if (access?.access !== "owner" || access.model.id !== modelId ||
      access.model.owner_id !== personId || access.model.is_template) throw unavailable;
  return access.model;
}
