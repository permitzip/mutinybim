// SPDX-License-Identifier: Apache-2.0
import type { ModelAccess, WebStore } from "./db";
import { can } from "./organization-permissions";

/** Personal ownership stays distinct. A regular team grant, an admin right,
 * or a publishing role in a partner company cannot stand in for ownership.
 * For a co-owner the model binding proves the company, since the directory's
 * personal model grants are visible to the account holding custody only. */
export async function publishingCompany(db: WebStore, actor: string, model: string, access: ModelAccess) {
  if (access !== "edit") return null;
  const binding = await db.companyModels.read(actor, model);
  if (!binding?.canManage) return null;
  const { groups } = await db.organizations.read(actor, model);
  return groups.find(g => g.id === binding.team && g.role === "owner" && can(g, "publish")) ?? null;
}
