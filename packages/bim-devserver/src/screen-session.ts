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
  return isViewOnlyAddress(requestUrl) ? { actorId: "*", canWrite: false, reportWriteAccess: true } : undefined;
}

/** Whether a request address (a `/sync` socket or an HTTP route) carries `access=view`. */
export function isViewOnlyAddress(address: string | URL | undefined): boolean {
  return new URL(address ?? "/", "http://local").searchParams.get(ACCESS_PARAM) === VIEW_ONLY;
}

/** What a view-only session is told when it asks the local server to change something. */
export const VIEW_ONLY_REFUSAL = "This session can only view the model, so the local server won't change anything for it. Open the editor without access=view to edit.";

/**
 * Routes a view-only session may still call with POST, because they only read: a drawing set's history and status,
 * and the built-in thermal estimate, which reads the model and keeps nothing.
 */
const READ_ONLY_POSTS: ReadonlySet<string> = new Set(["/api/local/drawing-sets/history", "/api/local/drawing-sets/status", "/api/thermal/run"]);

/**
 * Routes whose JSON body names what they do, and the actions that only read. The route reads the action, then asks
 * `viewSessionActionRefusal`; until then the top check lets these through.
 */
const READS_BY_ACTION: ReadonlyMap<string, readonly string[]> = new Map([
  ["/api/dev/merges", ["list"]],
  ["/api/thermal/room-study", ["status"]],
]);

/**
 * The HTTP check for a view-only session (`access=view` on the request): why the local server refuses this request, or
 * null to serve it. Reads (GET, HEAD, OPTIONS, and the few POST routes that only read) are served. Sign-in and sign-out
 * are served, as they change no model. Every other request is refused, so a route added later is refused until it is
 * listed here as a read. Without `access=view`, nothing changes: anyone on this computer edits the local demo.
 */
export function viewSessionRefusal(method: string | undefined, url: URL): string | null {
  if (!isViewOnlyAddress(url)) return null;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return null;
  if (url.pathname.startsWith("/auth/native/")) return null;
  if (method === "POST" && (READ_ONLY_POSTS.has(url.pathname) || READS_BY_ACTION.has(url.pathname))) return null;
  return VIEW_ONLY_REFUSAL;
}

/** For a route in READS_BY_ACTION: why a view-only session may not do `action` (unread or unknown too), or null. */
export function viewSessionActionRefusal(url: URL, action: unknown): string | null {
  if (!isViewOnlyAddress(url)) return null;
  const reads = READS_BY_ACTION.get(url.pathname) ?? [];
  return typeof action === "string" && reads.includes(action) ? null : VIEW_ONLY_REFUSAL;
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
