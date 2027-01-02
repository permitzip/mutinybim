// SPDX-License-Identifier: Apache-2.0

/** Main and its branches share one set for access checks. Release only this connection on leave. */
export function trackConnection<T extends { readonly base: string }>(live: Map<string, Set<T>>, entry: T): () => void {
  const { base } = entry;
  const connections = live.get(base) ?? new Set<T>();
  connections.add(entry);
  live.set(base, connections);
  return () => {
    if (connections.delete(entry) && connections.size === 0 && live.get(base) === connections) live.delete(base);
  };
}
