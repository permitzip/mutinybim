// SPDX-License-Identifier: Apache-2.0
/**
 * View-only sessions on the local demo (#3500). A page or agent that drives the editor by clicks and keys opens it
 * with `access=view`. The editor then joins the model as a viewer: it greys out editing, and the model server refuses
 * every edit from that connection whatever the page sends, so no key or click can change the model. A change the
 * demo needs is made the normal way, in a separate session: a script, a preview, then the person's approval.
 */
import type { ConnectionPrincipal } from "@permitzip/bim-sync";

/** The query parameter, on the editor page and on its `/sync` socket, that opens a view-only session. */
export const ACCESS_PARAM = "access";
export const VIEW_ONLY = "view";

/** The editor root's `data-mutiny-edit-access` (editAccessMark in the editor). */
export const EDIT_ACCESS_ATTRIBUTE = "data-mutiny-edit-access";

/**
 * Who a `/sync` connection is on this server. `access=view`: a viewer whose edits the server refuses, told so in its
 * welcome. Otherwise undefined: the local demo's usual open access, where anyone on this computer edits.
 */
export function syncPrincipal(requestUrl: string | undefined): ConnectionPrincipal | undefined {
  const access = new URL(requestUrl ?? "/", "http://local").searchParams.get(ACCESS_PARAM);
  return access === VIEW_ONLY ? { actorId: "*", canWrite: false, reportWriteAccess: true } : undefined;
}

/** The editor page of `modelId` (a disposable Showcase, normally) opened as a viewer. */
export function viewOnlyEditorUrl(origin: string, modelId: string, view: "plan" | "3d" | "sheet" = "plan"): string {
  const url = new URL(`/m/${encodeURIComponent(modelId)}`, origin);
  url.searchParams.set("view", view);
  url.searchParams.set(ACCESS_PARAM, VIEW_ONLY);
  return url.toString();
}

/**
 * The start-up check of a screen session: given what the editor root says, why it must not start, or null to start.
 * It starts only once the server has said this session may only look; `edit` and `waiting` (or no answer) refuse.
 */
export function screenSessionRefusal(editAccess: string | null | undefined): string | null {
  if (editAccess === "view") return null;
  if (editAccess === "edit") return "This editor session can change the model, so a screen session will not start. Open it with access=view.";
  return "The editor hasn't said yet that this session may only look, so a screen session will not start. Wait for the model to open, then check again.";
}
