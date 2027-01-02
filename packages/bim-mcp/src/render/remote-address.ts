// SPDX-License-Identifier: Apache-2.0
import { REMOTE_LIMITS } from "./remote-protocol";

/** Requests one render makes to a render worker at once. */
export const REMOTE_PARALLEL = { default: 4, max: REMOTE_LIMITS.parts } as const;

/** Why a render worker can't be used at this address, or null. */
export function remoteUrlIssue(url: URL): string | null {
  if (url.protocol === "https:") return null;
  if (url.protocol === "http:" && isPrivateHost(url.hostname)) return null;
  return "must start with https://, because the building's geometry crosses it. Plain http:// is only for an address or a name of this computer or a private network.";
}

/** An address of this computer or a private network, or a name kept for them. Where the name leads isn't checked. `URL` has already written an address the one usual way. */
function isPrivateHost(name: string): boolean {
  const host = name.replace(/\.$/, "");
  if (host.startsWith("[")) return host === "[::1]" || /^\[f[cd]/.test(host) || /^\[fe[89ab]/.test(host);
  if (/^[\d.]+$/.test(host)) return /^(127|10)\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\./.test(host);
  return !host.includes(".") || /\.(localhost|internal|local|svc|flycast)$/.test(host);
}
