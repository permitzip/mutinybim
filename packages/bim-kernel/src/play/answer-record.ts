import type { EffectRead, EffectSourceRow } from "../effects/graph";
import type { Lamp, LampSourceRow } from "../lamps/lamps";
import { GLOBAL_LEVEL } from "../partition";
import { asElementId, type BimElement, type ModelState } from "../types";

/**
 * What a guest's copy says in place of what their page can't work out.
 *
 * What lights a room and what turns it off are read from names, notes and files
 * that stay behind. So the server asks the add-ons, and the copy carries their
 * answers. It has a marker too: where that is, only these answers count, and an
 * add-on in the guest's page isn't asked to guess from what is missing.
 */

type Elements = ModelState["elements"];

export const ANSWER_KIND = "walk_answer";
const MARKER = "walk-answers";

export interface WalkAnswer {
  readonly effects?: EffectRead;
  readonly lamps?: readonly Lamp[];
}

/** An answer as a record of the copy, so that it is sent and changed like any other. */
export function answerRecord(id: string, answer: WalkAnswer): BimElement {
  const record = { id: asElementId(id), kind: ANSWER_KIND, version: 1, authoredRev: {}, partition: { level: GLOBAL_LEVEL, zone: "Z1", discipline: "general" }, ...answer };
  return record as unknown as BimElement;
}

export const answersMarker = (): BimElement => answerRecord(MARKER, {});

const answerOf = (record: BimElement | undefined): WalkAnswer | null => ((record?.kind as string | undefined) === ANSWER_KIND ? (record as unknown as WalkAnswer) : null);

/** Whether this is a copy that brings its answers with it. */
export const answersHere = (elements: Elements): boolean => answerOf(elements[asElementId(MARKER)]) !== null;

export const SENT_EFFECTS: EffectSourceRow = { id: "kernel.sent_effects", label: "What the server read", kinds: [ANSWER_KIND], read: (record) => answerOf(record)?.effects ?? null };
export const SENT_LAMPS: LampSourceRow = { id: "kernel.sent_lamps", label: "What the server read", kinds: [ANSWER_KIND], read: (record) => answerOf(record)?.lamps ?? null };
