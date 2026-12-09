// SPDX-License-Identifier: Apache-2.0
import { mayCarryPrivateNotes, privateNoteFieldReplacer } from "@permitzip/bim-kernel";

/** All messages here are JSON frames serialized by the model hub. Project at the
 * hosted transport boundary so live state, outcomes, and history use the same
 * note visibility, without changing the state the sequencer decides from.
 * The note rule is the kernel's audience projection: legacy `privateNote` and
 * party-scoped `privateNotes` are both withheld unless the reader may see them. */
export function withoutInternalNotesOnWire(data: string, includePrivateNotes = false): string {
  if (!mayCarryPrivateNotes(data)) return data;
  if (includePrivateNotes && !data.includes('"privateNoteOrigin"')) return data;
  const notes = privateNoteFieldReplacer({ readerPartyId: includePrivateNotes ? "*" : null });
  return JSON.stringify(JSON.parse(data) as unknown, (field, value: unknown): unknown => {
    if (field === "privateNoteOrigin") return undefined;
    if (includePrivateNotes) return value;
    const kept = notes(field, value);
    if (kept === undefined || field !== "authored" || !Array.isArray(kept)) return kept;
    // Graph changes also carry a canonical record encoded in AuthoredWrite.value.
    // The full fingerprint is useful to the sequencer, never to an outside reader.
    return kept.map((write: unknown) => {
      if (!write || typeof write !== "object" || !("value" in write) ||
        typeof write.value !== "string" || !mayCarryPrivateNotes(write.value)) return write;
      try {
        return { ...write, value: JSON.stringify(JSON.parse(write.value) as unknown, notes) };
      } catch {
        // Never keep a value that looks like a private record we could not parse.
        return { ...write, value: "[Internal data omitted]" };
      }
    });
  });
}
