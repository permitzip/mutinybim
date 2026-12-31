import { catalogSource, type LookupCatalog, type StoredReferenceSource } from "./lookup-catalog";

/** Stands in for `reference-source.ts` in a lookup's program. The runner's build defines the catalog once as a JSON string. */
declare const LOOKUP_CATALOG: LookupCatalog | string;

const catalog: LookupCatalog = typeof LOOKUP_CATALOG === "string" ? (JSON.parse(LOOKUP_CATALOG) as LookupCatalog) : LOOKUP_CATALOG;

export const PREBUILT_LOOKUP_CATALOG: LookupCatalog | null = catalog;
export const REFERENCE_SOURCE: StoredReferenceSource = catalogSource(catalog);
