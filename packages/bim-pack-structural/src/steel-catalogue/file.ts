import { z } from "zod";

/**
 * The catalogue file: what the importer writes and the loader reads.
 *
 * One entry per shape. Values are kept as the source's own text, in its
 * customary units, so no precision is lost and a re-import is byte-for-byte
 * repeatable; the metric block's text is kept beside it for cross-checking.
 * Nothing is stored for a property that does not apply to the shape's family.
 */

export const STEEL_CATALOGUE_FORMAT = "mutinybim.steel-shapes";
export const STEEL_CATALOGUE_FORMAT_VERSION = 1;

export const steelCatalogueSourceSchema = z.object({
  /** The publication the rows come from ("AISC Shapes Database"). */
  publication: z.string().min(1),
  /** Its release ("v16.0"). */
  release: z.string().min(1),
  /** The edition of the printed reference the release says it is consistent with. */
  consistentWith: z.string().optional(),
  /** The release date the source's own readme states. */
  releaseDate: z.string().optional(),
  /** The terms of use the source states, in its words, if any are to be carried with the rows. */
  notice: z.string().optional(),
});
export type SteelCatalogueSource = z.infer<typeof steelCatalogueSourceSchema>;

export const steelCatalogueShapeSchema = z.object({
  type: z.string().min(1),
  /** The designation as the printed manual writes it: the primary id. */
  manual: z.string().min(1),
  /** The EDI standard nomenclature. */
  edi: z.string().min(1),
  metricManual: z.string().min(1),
  metricEdi: z.string().min(1),
  /** The source's special-note flag: "T" or "F"; null where the family has none. */
  specialNote: z.enum(["T", "F"]).nullable(),
  /** Customary-unit values as the source writes them, by property key. */
  values: z.record(z.string(), z.string()),
  /** The metric block's values as the source writes them, by property key. */
  metricValues: z.record(z.string(), z.string()),
});
export type SteelCatalogueShape = z.infer<typeof steelCatalogueShapeSchema>;

export const steelCatalogueFileSchema = z.object({
  format: z.literal(STEEL_CATALOGUE_FORMAT),
  version: z.literal(STEEL_CATALOGUE_FORMAT_VERSION),
  source: steelCatalogueSourceSchema,
  /**
   * Whether anyone has confirmed the values against the printed reference.
   * An import never sets `attested` by itself; a person does, with a note.
   */
  verification: z.object({ state: z.enum(["unverified", "attested"]), note: z.string().optional() }),
  shapes: z.array(steelCatalogueShapeSchema),
});
export type SteelCatalogueFile = z.infer<typeof steelCatalogueFileSchema>;
