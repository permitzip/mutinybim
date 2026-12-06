// SPDX-License-Identifier: Apache-2.0
/** All messages here are JSON frames serialized by the model hub. Project at the
 * hosted transport boundary so live state, outcomes, and history use the same
 * note visibility, without changing the state the sequencer decides from. */
export function withoutInternalNotesOnWire(data: string, includePrivateNotes = false): string {
  if (!data.includes('"privateNoteOrigin"') && (includePrivateNotes || (!data.includes('"privateNote"') && !data.includes('\\"privateNote\\"')))) return data;
  return JSON.stringify(JSON.parse(data) as unknown, (field, value: unknown): unknown => {
    if (field === "privateNoteOrigin") return undefined;
    if (includePrivateNotes) return value;
    if (field === "privateNote") return undefined;
    if (field !== "authored" || !Array.isArray(value)) return value;
    // Graph changes also carry a canonical record encoded in AuthoredWrite.value.
    // The full fingerprint is useful to the sequencer, never to an outside reader.
    return value.map((write: unknown) => {
      if (!write || typeof write !== "object" || !("value" in write) ||
        typeof write.value !== "string" || !write.value.includes('"privateNote"')) return write;
      try {
        return { ...write, value: JSON.stringify(JSON.parse(write.value) as unknown, (key, v: unknown) => key === "privateNote" ? undefined : v) };
      } catch {
        // Never keep a value that looks like a private record we could not parse.
        return { ...write, value: "[Internal data omitted]" };
      }
    });
  });
}
