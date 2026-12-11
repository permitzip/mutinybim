// SPDX-License-Identifier: Apache-2.0
/**
 * Paging for stores that hold a whole folder's names at once (disk, memory):
 * the same key-ordered pages, cursors and limits a bucket gives.
 */
import type { ListedObject, ListOptions, ObjectPage } from "./object-store";

/** The most objects and folders on one page, as S3 gives. */
export const MAX_PAGE = 1000;

/** One entry directly under a folder. */
export type FolderEntry = { readonly _tag: "object"; readonly object: ListedObject } | { readonly _tag: "folder"; readonly name: string };

const nameOf = (entry: FolderEntry) => (entry._tag === "object" ? entry.object.name : entry.name);

/**
 * One page of a folder's entries.
 *
 * @param entries - Every entry directly under the folder, in any order.
 * @param options - The page to return.
 * @returns The page: entries after the cursor, in name order, at most `limit` of them.
 */
export function pageOf(entries: readonly FolderEntry[], options: ListOptions = {}): ObjectPage {
  const limit = Math.max(1, Math.min(MAX_PAGE, Math.floor(options.limit ?? MAX_PAGE)));
  const after = options.cursor;
  const sorted = [...entries].sort((a, b) => (nameOf(a) < nameOf(b) ? -1 : nameOf(a) > nameOf(b) ? 1 : 0));
  const remaining = after === undefined ? sorted : sorted.filter((e) => nameOf(e) > after);
  const page = remaining.slice(0, limit);
  const last = page[page.length - 1];
  return {
    objects: page.flatMap((e) => (e._tag === "object" ? [e.object] : [])),
    folders: page.flatMap((e) => (e._tag === "folder" ? [e.name] : [])),
    ...(remaining.length > limit && last ? { nextCursor: nameOf(last) } : {}),
  };
}
