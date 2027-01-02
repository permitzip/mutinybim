// SPDX-License-Identifier: Apache-2.0

// Array iteration skips holes. A missing observation is never a valid measurement.
export function complete(values: readonly unknown[], limit: number): boolean {
  if (!Array.isArray(values) || !values.length || values.length > limit) return false;
  for (let i = 0; i < values.length; i++) if (!Object.hasOwn(values, i) || values[i] == null) return false;
  return true;
}

/** The other candidates with exactly the best one's score. A tie is settled by id, which says nothing of the site. */
export function tiedWith<T extends { readonly id: string }>(ranked: readonly T[], score: (row: T) => readonly number[]): string[] {
  const [best, ...rest] = ranked;
  if (!best) return [];
  const top = score(best);
  return rest.filter(row => score(row).every((v, i) => v === top[i])).map(row => row.id);
}
