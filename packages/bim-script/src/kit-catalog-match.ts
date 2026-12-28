// SPDX-License-Identifier: Apache-2.0
import { layerTakeoff, matchCatalogs, type CatalogMatch, type CatalogPick, type ProductCatalog } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { onCompleteWorking } from "./working";

/** What `cost.catalogMatch` looks up, and where. */
export interface CatalogMatchSpec {
  readonly catalogs: readonly ProductCatalog[];
  /** What a person chose, one for each component. */
  readonly picks?: readonly CatalogPick[];
  /** Read the materials of only these elements' layers. Left out: every wall, slab and roof. Give [] to read none. */
  readonly elementIds?: readonly string[];
  /** Other things to match by id, such as the products of a paint recipe. */
  readonly components?: readonly string[];
}

/** `areaM2` is the net area of that material's layers, or null for one from `components`. */
export interface CatalogComponentMatch extends CatalogMatch {
  readonly name: string | null;
  readonly areaM2: number | null;
}

export interface CatalogComponentReport {
  readonly matches: readonly CatalogComponentMatch[];
  /** Picks for components nothing here uses. */
  readonly unusedPicks: readonly CatalogPick[];
  /** Elements named whose layers couldn't be read. */
  readonly notMeasured: readonly { readonly elementId: string; readonly reason: string }[];
  /** Every component is chosen, and every element was read. */
  readonly complete: boolean;
}

const HELPER = "cost.catalogMatch";
const SPEC = knownOptionKeys<CatalogMatchSpec>({ catalogs: true, picks: true, elementIds: true, components: true });
const CATALOG = knownOptionKeys<ProductCatalog>({ id: true, revision: true, source: true, records: true });
const RECORD = knownOptionKeys<ProductCatalog["records"][number]>({ id: true, name: true, fits: true });
const PICK = knownOptionKeys<CatalogPick>({ component: true, catalog: true, record: true, revision: true });

const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const need = (ok: boolean, message: string): void => {
  if (!ok) throw new ScriptRunError(`${HELPER}: ${message}`);
};
const isTexts = (v: unknown): boolean => v === undefined || (Array.isArray(v) && v.every(isText));

export function readCatalogMatch(ctx: ScriptContext, spec: CatalogMatchSpec): CatalogComponentReport {
  if (spec) assertKnownOptions(spec, SPEC, HELPER);
  need(Array.isArray(spec?.catalogs as unknown) && spec.catalogs.length > 0, "give catalogs, a list like [{ id, revision, source, records: [{ id, name, fits }] }].");
  for (const c of spec.catalogs) {
    assertKnownOptions(c, CATALOG, `${HELPER}.catalogs`);
    need(isText(c.id) && isText(c.revision) && isText(c.source) && Array.isArray(c.records as unknown), "each catalog needs an id, a revision, its source and its records.");
    for (const r of c.records) {
      assertKnownOptions(r, RECORD, `${HELPER}.records`);
      need(isText(r.id) && Array.isArray(r.fits as unknown) && r.fits.every(isText), `each record of ${c.id} needs an id and fits, the ids of the components it can be.`);
    }
  }
  need(spec.picks === undefined || Array.isArray(spec.picks as unknown), "picks must be a list like [{ component, catalog, record, revision }].");
  for (const p of spec.picks ?? []) {
    assertKnownOptions(p, PICK, `${HELPER}.picks`);
    need(isText(p.component) && isText(p.catalog) && isText(p.record) && isText(p.revision), "each pick needs a component, a catalog, a record and the revision it was picked from.");
  }
  need(isTexts(spec.elementIds) && isTexts(spec.components), "elementIds and components must be lists of ids.");
  return onCompleteWorking(ctx, HELPER, (model) => {
    const { lines, notMeasured } = spec.elementIds?.length === 0 ? { lines: [], notMeasured: [] } : layerTakeoff(model.elements, spec.elementIds ? { elementIds: spec.elementIds } : {});
    const areas = new Map<string, { name: string | null; areaM2: number }>();
    for (const l of lines) if (l.space === "solid") areas.set(l.materialId, { name: l.material, areaM2: (areas.get(l.materialId)?.areaM2 ?? 0) + l.areaM2 });
    try {
      const report = matchCatalogs([...areas.keys(), ...(spec.components ?? [])], spec.catalogs, spec.picks ?? []);
      return {
        matches: report.matches.map((m) => ({ ...m, name: areas.get(m.component)?.name ?? null, areaM2: areas.get(m.component)?.areaM2 ?? null })),
        unusedPicks: report.unusedPicks, notMeasured, complete: report.complete && notMeasured.length === 0,
      };
    } catch (error) {
      throw new ScriptRunError(`${HELPER}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}
