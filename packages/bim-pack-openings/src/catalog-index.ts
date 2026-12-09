/**
 * Catalog records of one type from the kernel's kind index (`elementsOfKind`), which is reused across revisions: the
 * work is the model's catalog records, not a pass over every element. Lint runs these on every edit, so they must not
 * scan the model (CONTRIBUTING: no full-model scans on hot paths). Same order as `catalogRecords`: by name, numbers
 * in natural order.
 */
import { catalogEntryName, elementsOfKind, type BimElement, type CatalogEntryOf, type CatalogEntryType, type CatalogRecord } from "@permitzip/bim-kernel";

type Elements = Readonly<Record<string, BimElement>>;

const compare = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

export function indexedRecords<T extends CatalogEntryType>(elements: Elements, type: T): CatalogRecord<CatalogEntryOf<T>>[] {
  const out: CatalogRecord<CatalogEntryOf<T>>[] = [];
  for (const el of elementsOfKind(elements, "service_catalog")) {
    if (el.entry.type === type) out.push({ id: el.id, entry: el.entry as CatalogEntryOf<T> });
  }
  return out.sort((a, b) => compare(catalogEntryName(a.entry), catalogEntryName(b.entry)));
}

/** Whether the model holds any record of this type: stops at the first. */
export function hasRecordOf(elements: Elements, type: CatalogEntryType): boolean {
  return elementsOfKind(elements, "service_catalog").some((el) => el.entry.type === type);
}
