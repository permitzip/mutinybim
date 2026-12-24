import { canonicalJson, KEYNOTE_FIELD, type BimElement } from "@permitzip/bim-kernel";

/**
 * What a clash check never reads. Two records that differ only here get the
 * same clash answer, so a save that only adds a keynote to a duct needs no
 * check of the duct's surroundings.
 *
 * This lists what is NOT read, so a field nobody thought of is checked: a slow
 * check is better than a missed clash. `clash-inputs.test.ts` in
 * bim-script runs the rules over the Showcase and fails when one of them reads a field listed here.
 */
export const NOT_READ_BY_CLASH_CHECKS = {
  /** On any record: which save wrote it. */
  record: ["version", "authoredRev"],
  /** In a placed part's or a run's `values`: how drawings word it. */
  values: [KEYNOTE_FIELD],
} as const;

const RECORD: ReadonlySet<string> = new Set(NOT_READ_BY_CLASH_CHECKS.record);
const VALUES: ReadonlySet<string> = new Set(NOT_READ_BY_CLASH_CHECKS.values);

function without(record: object, left: ReadonlySet<string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !left.has(key)));
}

function clashInputs(el: BimElement): string {
  const record = without(el, RECORD);
  if (typeof record.values === "object" && record.values !== null) {
    const values = without(record.values, VALUES);
    // The first keynote on a part can also be its first value.
    if (Object.keys(values).length > 0) record.values = values;
    else delete record.values;
  }
  return canonicalJson(record);
}

/** Whether a clash check answers the same for both states of one record. A record made or removed never does. */
export function sameForClashChecks(was: BimElement | undefined, now: BimElement | undefined): boolean {
  return was === now || (was !== undefined && now !== undefined && clashInputs(was) === clashInputs(now));
}
