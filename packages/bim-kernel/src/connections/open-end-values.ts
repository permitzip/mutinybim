import type { BimElement, ParamValue } from "../types";
import { runLabel } from "../routing/run-label";

/**
 * A run end left open on purpose: an indirect waste or condensate line that
 * stops above its receptor with an air gap. The mark sits on the pipe segment
 * as two ordinary element values per end, so it saves, syncs, copies and
 * moves with the pipe and needs no new stored field:
 *
 *   `kernel.open_end_start` / `kernel.open_end_end`  `"open_as_designed"`
 *   `kernel.open_end_start_reason` / `..._end_reason`  free text, optional
 *
 * The mark says only that the end is meant to stay open. It is not a finding
 * that the discharge is right: the air gap, the receptor, the opening and the
 * direction are still reviewed (`plumbing.reviewIndirectWaste`,
 * `indirect-waste-no-air-gap`). Only a pipe on one of these systems can carry it.
 */

export const OPEN_END_STATUS = "open_as_designed";
export const OPEN_END_REASON_MAX = 200;
const ENDS = ["start", "end"] as const;
type End = (typeof ENDS)[number];

/** The system kinds whose lines may end open on purpose: they discharge through an air gap. */
const DISCHARGE_KINDS: ReadonlySet<string> = new Set(["indirect_waste", "condensate"]);

export const openEndKey = (end: End): string => `kernel.open_end_${end}`;
export const openEndReasonKey = (end: End): string => `${openEndKey(end)}_reason`;
const OWN_KEYS: ReadonlySet<string> = new Set(ENDS.flatMap((e) => [openEndKey(e), openEndReasonKey(e)]));

export function isOpenEndKey(key: string): boolean {
  return key.startsWith("kernel.open_end_");
}

/** What a segment's own values say about one end: null when it is not marked. */
export function endMarkedOpen(values: Readonly<Record<string, ParamValue>> | undefined, end: End): { readonly status: typeof OPEN_END_STATUS; readonly reason?: string } | null {
  if (values?.[openEndKey(end)] !== OPEN_END_STATUS) return null;
  const reason = values[openEndReasonKey(end)];
  return typeof reason === "string" && reason.trim() !== "" ? { status: OPEN_END_STATUS, reason } : { status: OPEN_END_STATUS };
}

/** Why these values can't be written on this element, in words, or null. Called for every `set_element_values`. */
export function openEndValueRefusal(el: BimElement, incoming: Readonly<Record<string, ParamValue | null>>, elements: Readonly<Record<string, BimElement>>): string | null {
  const keys = Object.keys(incoming).filter(isOpenEndKey);
  if (keys.length === 0) return null;
  const unknown = keys.find((k) => !OWN_KEYS.has(k));
  if (unknown) return `${unknown} isn't an open-end value. They are ${[...OWN_KEYS].join(", ")}`;
  if (el.kind !== "run_segment" || el.domain !== "pipe") return "Only a pipe segment's end can be marked open as designed";
  const system = elements[el.systemId];
  const kind = system?.kind === "mep_system" ? system.systemKind : null;
  if (kind === null || !DISCHARGE_KINDS.has(kind)) {
    return `${runLabel(elements, el)} is on ${kind ? `a ${kind.replace(/_/g, " ")}` : "no"} system. Only an indirect waste or condensate line ends open on purpose; leave any other open end to be connected or capped`;
  }
  const values = incoming;
  for (const end of ENDS) {
    const status = values[openEndKey(end)];
    const reason = values[openEndReasonKey(end)];
    if (status !== undefined && status !== null) {
      if (status !== OPEN_END_STATUS) return `${openEndKey(end)} is "${OPEN_END_STATUS}", or null to clear it`;
      if (el.links[end]) return `${runLabel(elements, el)}'s ${end} is joined to something, so it isn't an open end. Disconnect it first`;
    }
    if (reason !== undefined && reason !== null) {
      if (typeof reason !== "string") return `${openEndReasonKey(end)} is text`;
      if (reason.length > OPEN_END_REASON_MAX) return `${openEndReasonKey(end)} must be at most ${OPEN_END_REASON_MAX} characters`;
      const marked = status !== undefined ? status === OPEN_END_STATUS : el.values?.[openEndKey(end)] === OPEN_END_STATUS;
      if (!marked) return `Give ${openEndKey(end)} when you give a reason: a reason belongs to a marked end`;
    }
  }
  return null;
}
