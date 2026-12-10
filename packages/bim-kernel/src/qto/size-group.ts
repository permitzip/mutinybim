/**
 * Quantity-row group keys. Kernel-internal; deliberately not re-exported from
 * `qto/index.ts`.
 */

/**
 * Between a quantity row's group key and its size
 * (`code:<system>:<code>|2" copper`): sized runs sum per size.
 */
export const SIZE_GROUP_SEPARATOR = "|";

/** The system and code of a `code:<system>:<code>` key, read whole (any `|` stays in the code); null for any other key. */
export function parseCodeGroup(group: string): { readonly system: string; readonly code: string } | null {
  if (!group.startsWith("code:")) return null;
  const rest = group.slice("code:".length);
  const at = rest.lastIndexOf(":");
  if (at <= 0 || at === rest.length - 1) return null;
  return { system: rest.slice(0, at), code: rest.slice(at + 1) };
}
