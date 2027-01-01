// SPDX-License-Identifier: Apache-2.0
import type { ModelAccessRequest } from "@permitzip/bim-script";
import type { LinkedModelsView } from "./my-models";

export const linkedConnectPath = (provider: string) => `/auth/${provider}/models/start?return_to=%2Fmodels`;

/** Project the same fresh, account-scoped inventory as My models. Only expose
 * local aliases. The remote project ID is an exact filter, never a grant. */
export function linkedProjectReport(view: LinkedModelsView, origin: string,
  { action, projectId, page = 1 }: Extract<ModelAccessRequest, { action: "linkedProjects" }>) {
  const size = 40;
  const start = (page - 1) * size;
  const hosts = view.sections.map(({ provider, rows, state, reconnectReason }) => {
    const matches = state !== "ok" ? [] : projectId === undefined ? rows : rows.filter(r => r.remote_project_id === projectId);
    return {
      provider: provider.id, label: provider.models.label, state,
      ...(reconnectReason && { reconnectReason }),
      ...(state === "reconnect" || state === "not_linked" ? { connectUrl: origin + linkedConnectPath(provider.id) } : {}),
      models: matches.slice(start, start + size).map(row => ({
        model_id: row.alias_id, label: row.label, canEdit: row.can_edit,
      })),
      nextPage: start + size < matches.length ? page + 1 : null,
    };
  });
  return { action, page, hosts, unavailable: view.keyMissing.map(p => p.id) };
}
