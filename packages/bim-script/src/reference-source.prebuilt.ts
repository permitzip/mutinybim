import { catalogSource, type LookupCatalog, type ReferenceSource } from "./lookup-catalog";

/** Stands in for `reference-source.ts` in a lookup's program. The runner's build defines the catalog. */
declare const LOOKUP_CATALOG: LookupCatalog;

export const REFERENCE_SOURCE: ReferenceSource = catalogSource(LOOKUP_CATALOG);
