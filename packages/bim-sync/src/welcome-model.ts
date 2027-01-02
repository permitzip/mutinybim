// SPDX-License-Identifier: Apache-2.0
import { elementKeys, type BimElement, type ModelState } from "@permitzip/bim-kernel";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** JSON as received, including object key order. Unusually deep data takes
 * the ordinary fresh-copy path instead of risking the call stack. */
function equal(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true;
  if (depth >= 64 || !record(a) || !record(b) || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  const keys = Object.keys(a);
  const incoming = Object.keys(b);
  if (keys.length !== incoming.length) return false;
  let i = 0;
  for (const key of keys) {
    if (key !== incoming[i++] || !equal(a[key], b[key], depth + 1)) return false;
  }
  return true;
}

/** Only for a freshly decoded, private JSON copy. Walk the incoming keys so
 * nothing absent from this reader's new projection can survive. Keep the
 * incoming dictionary in place to avoid a third large table during a join. */
export function reuseWelcomeModel(held: ModelState, fresh: ModelState): ModelState {
  const elements: Record<string, BimElement> = fresh.elements;
  const ids = elementKeys(elements);
  const before = held.revision === fresh.revision ? elementKeys(held.elements) : undefined;
  let unchanged = before?.length === ids.length;
  let i = 0;
  for (const id of ids) {
    const old = held.elements[id];
    if (old && equal(old, elements[id])) elements[id] = old;
    else unchanged = false;
    if (unchanged && before?.[i++] !== id) unchanged = false;
  }
  // All or nothing: indexes kept per `elements` object also read settings and connections.
  return unchanged && equal(held, { ...fresh, elements: held.elements }) ? held : fresh;
}
