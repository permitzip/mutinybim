import type { BimElement } from "../types";

/** The host an element names, or null. */
export function hostIdOf(el: BimElement | undefined): string | null {
  if (!el || !("hostId" in el)) return null;
  const host: unknown = el.hostId;
  return typeof host === "string" && host !== "" ? host : null;
}
