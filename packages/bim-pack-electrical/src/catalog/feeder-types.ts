import { z } from "zod";
import { parseConductorSize } from "@permitzip/bim-calc";
import { conductorSetSchema, catalogEntryOf, catalogKey, catalogRecords, elementValues, linkAdapterId, linkDesign, serviceLinkName, type BimElement, type CatalogEntryTypeRow, type CatalogEntryUse, type ConductorSet, type ElectricalLinkDesign, type ModelState, type ServiceLink } from "@permitzip/bim-kernel";

/**
 * Feeder types (moved from the kernel's catalog in round 12, stored bytes
 * unchanged): a feeder mark ("F225", "F100T") with its breaker, conductor
 * sets, ground and conduit. Feeders name it (`feederType` on the link); its
 * conductors are the feeder's unless the feeder has its own. Stored type
 * `feeder_type`, ids `etype:feeder:<MARK>`.
 */

type Elements = Readonly<Record<string, BimElement>>;

const text = (max: number) => z.string().trim().max(max);
const key = (max: number) => z.string().trim().min(1).max(max);

const conductorSchema = conductorSetSchema.safeExtend({
  /** Explicit phase-only inventory. A blank neutral size alone is inconclusive. */
  neutralCount: z.literal(0).optional(),
}).strip();

const raceway = z.object({
  /** "emt", "pvc40", "pvc80", or what the engineer writes ("RMC"). */
  type: key(12),
  /** Trade size as written: "2-1/2". */
  tradeSize: key(12),
});
export type FeederRaceway = z.infer<typeof raceway>;

function validNeutral(c: z.infer<typeof conductorSchema>, poles: number | undefined): boolean {
  return c.neutralCount !== 0 || (poles !== undefined && poles > 1 && c.neutralSize === undefined);
}

export const feederTypeSchema = z.object({
  type: z.literal("feeder_type"),
  /** The mark drawn in the feeder oval and printed in the feeder schedule ("F225"). */
  mark: key(20),
  /** Overcurrent device trip, amps. */
  ratingA: z.number().positive().max(10_000),
  poles: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  conductors: conductorSchema,
  /** Conductor insulation as written ("THHN", "XHHW-2"). */
  insulation: key(12),
  /** Raceway above grade (one per set). */
  conduit: raceway.nullable(),
  /** Raceway below grade, when it differs. */
  conduitBelowGrade: raceway.nullable(),
  description: text(160),
  /** Where the sizes came from: the code calc that proposed them (with its clauses), or the engineer. */
  basis: z
    .object({
      source: z.enum(["calc", "engineer"]),
      text: text(400),
      cite: z.array(text(160)).max(16),
    })
    .optional(),
}).refine(({ conductors, poles }) => validNeutral(conductors, poles), {
  path: ["conductors", "neutralCount"],
  message: "Use zero neutrals only for a two- or three-pole type without a neutral size.",
});
export type FeederTypeEntry = z.infer<typeof feederTypeSchema>;

// A stored type may predate validation. Keep a damaged mark occupied and
// its independently readable quantities available, without offering it as
// a complete inventory. Catalog records are immutable across readers.
type StoredType =
  | { entry: FeederTypeEntry; partial?: never; draft?: never; readings?: never }
  | { entry: null; partial: PartialInventory; draft?: FeederTypeDraft; readings: ReturnType<typeof typeReadings> };
const storedTypes = new WeakMap<FeederTypeEntry, StoredType>();

// Older text may exceed today's input limits. Preserve it exactly for
// repair. Only the writer enforces those limits on the next save.
const storedRaceway = z.looseObject({
  type: z.string().trim().min(1),
  tradeSize: z.string().trim().min(1),
}).nullable();
const storedFeeder = feederTypeSchema.safeExtend({
  insulation: z.string(),
  description: z.string(),
  conduit: storedRaceway,
  conduitBelowGrade: storedRaceway,
});

// A schedule cannot borrow a feeder's override just because a catalog
// field is too damaged to edit. Keep verified values out of the writer.
// A damaged product can still have a known size. Only an omitted
// below-grade declaration inherits the above-grade specification.
const readableRaceway = z.looseObject({
  type: z.string().trim().catch(""),
  tradeSize: z.string().trim().catch(""),
}).nullish().catch({ type: "", tradeSize: "" });

function typeReadings(raw: FeederTypeEntry) {
  const fields = storedFeeder.shape;
  const poles = fields.poles.safeParse(raw.poles).data;
  const wire = conductorSchema.safeParse(raw.conductors).data;
  return {
    mark: typeof raw.mark === "string" ? raw.mark.trim() : "",
    ratingA: fields.ratingA.safeParse(raw.ratingA).data,
    poles,
    conductors: wire && validNeutral(wire, poles) ? wire : undefined,
    insulation: fields.insulation.safeParse(raw.insulation).data,
    description: fields.description.safeParse(raw.description).data,
    conduit: readableRaceway.safeParse(raw.conduit).data,
    conduitBelowGrade: readableRaceway.safeParse(raw.conduitBelowGrade).data,
  };
}

function readType(raw: FeederTypeEntry): StoredType {
  const cached = storedTypes.get(raw);
  if (cached) return cached;
  const record = { ...raw, conduit: raw.conduit ?? null, conduitBelowGrade: raw.conduitBelowGrade ?? null };
  const parsed = storedFeeder.safeParse(record);
  const draft = parsed.success ? undefined : repairableType.safeParse(record).data;
  const result: StoredType = parsed.success
    ? { entry: parsed.data }
    : { entry: null, readings: typeReadings(raw), partial: draft?.conductors ?? repairableType.shape.conductors.safeParse(raw.conductors).data ?? unknownInventory, ...(draft && { draft }) };
  storedTypes.set(raw, result);
  return result;
}

export function storedFeederType(elements: Elements, mark: string): StoredType | null {
  const raw = catalogEntryOf(elements, "feeder_type", mark);
  return raw ? readType(raw) : null;
}

export function feederTypeOf(elements: Elements, mark: string): FeederTypeEntry | null {
  return storedFeederType(elements, mark)?.entry ?? null;
}

export function feederTypes(model: Pick<ModelState, "elements">) {
  return catalogRecords(model, "feeder_type").flatMap(({ id, entry }) => {
    const valid = readType(entry).entry;
    return valid ? [{ id, entry: valid }] : [];
  });
}

/** Names still occupied by records that cannot be offered as usable wire. */
export function unreadableFeederMarks(model: Pick<ModelState, "elements">) {
  return catalogRecords(model, "feeder_type").flatMap(({ entry }) =>
    !readType(entry).entry && typeof entry.mark === "string" ? [entry.mark] : []);
}

/** Even a mark too damaged to open in the form can still be deleted when unused. */
export function editableFeederTypes(model: Pick<ModelState, "elements">) {
  return catalogRecords(model, "feeder_type").flatMap(({ entry }) => {
    const saved = readType(entry);
    const mark = saved.entry?.mark ?? saved.readings?.mark;
    return mark ? [{ mark, form: saved.entry ?? saved.draft, entry: saved.entry }] : [];
  });
}

/** Size token for print only. A stored "#2" already contains its prefix. */
export function feederSizeToken(size: string): string {
  return parseConductorSize(size) ?? size.replace(/^#(?=.)/, "");
}

/** As drawings write sizes: "#4/0", "250 kcmil". */
function wire(value: string): string {
  const size = feederSizeToken(value);
  return /^\d+$/.test(size) && Number(size) >= 250 ? `${size} kcmil` : `#${size}`;
}

/** Conductors as a feeder schedule prints them: "(2) sets of 4-#350, 1-#2 EGC Cu THHN". `hots` is how many hot conductors (poles). */
export function conductorText(c: ConductorSet, hots: number, insulation?: string): string {
  const neutral = c.neutralSize ? `, 1-${wire(c.neutralSize)} N` : "";
  const ground = c.groundSize ? `, 1-${wire(c.groundSize)} ${c.groundRole === "ssbj" ? "SSBJ" : "EGC"}` : "";
  return `${c.sets > 1 ? `(${c.sets}) sets of ` : ""}${hots}-${wire(c.phaseSize)}${neutral}${ground} ${c.material === "cu" ? "Cu" : "Al"}${insulation ? ` ${insulation}` : ""}`;
}

const CONDUIT_LABELS: Readonly<Record<string, string>> = { emt: "EMT", pvc40: "PVC Sch 40", pvc80: "PVC Sch 80" };

/** "2-1/2 in EMT". */
export function racewayText(r: { readonly type: string; readonly tradeSize: string }): string {
  const family = CONDUIT_LABELS[r.type.toLowerCase()] ?? r.type;
  return r.tradeSize ? `${r.tradeSize} in ${family}`.trimEnd() : family || "unspecified";
}

/** A feeder type as one schedule line: "225 A 3P; 4-#4/0, 1-#4 EGC Cu THHN in 2-1/2 in EMT (each); below grade 3 in PVC Sch 40". */
export function feederTypeText(entry: FeederTypeEntry): string {
  const each = entry.conductors.sets > 1 ? " each" : "";
  const above = entry.conduit ? ` in ${racewayText(entry.conduit)}${each}` : "";
  const below = entry.conduitBelowGrade ? `; below grade ${racewayText(entry.conduitBelowGrade)}${each}` : "";
  return `${entry.ratingA} A ${entry.poles}P; ${conductorText(entry.conductors, entry.poles, entry.insulation)}${above}${below}`;
}

/** A feeder type as schedules, tags and the one-line read it (the shape a link-type catalog row returns). */
export interface FeederTypeScheduleRecord {
  readonly mark: string;
  readonly description?: string;
  readonly conductors?: ConductorSet;
  /** These cells are still readable when the combined wire label is not. */
  readonly partialConductors?: Partial<Pick<ConductorSet, "sets" | "material" | "groundSize">>;
  /** "3 in PVC Sch 40". */
  readonly conduitBelowGrade?: string;
  readonly conduitAboveGrade?: string;
  readonly ratingA?: number;
  readonly poles?: 1 | 2 | 3;
  readonly insulation?: string;
  /** `feederTypeText`: the whole line. */
  readonly text: string;
}

const scheduleCache = new WeakMap<object, readonly FeederTypeScheduleRecord[]>();

/** Every feeder type in the catalog, in mark order, as schedules print it. Cached per model state. */
export function feederTypeScheduleRecords(elements: Elements): readonly FeederTypeScheduleRecord[] {
  const known = scheduleCache.get(elements);
  if (known) return known;
  const out: FeederTypeScheduleRecord[] = [];
  for (const { entry: raw } of catalogRecords({ elements }, "feeder_type")) {
    const saved = readType(raw);
    const e = saved.entry === null ? saved.readings : saved.entry;
    if (!e.mark) continue;
    out.push({
      mark: e.mark,
      ...(e.description ? { description: e.description } : {}),
      ...(e.conductors ? { conductors: e.conductors } : {
        partialConductors: { sets: saved.partial?.sets, material: saved.partial?.material, groundSize: saved.partial?.groundSize ?? undefined },
      }),
      ...(e.conduitBelowGrade ? { conduitBelowGrade: racewayText(e.conduitBelowGrade) } : {}),
      ...(e.conduit ? { conduitAboveGrade: racewayText(e.conduit) } : {}),
      ratingA: e.ratingA,
      poles: e.poles,
      insulation: e.insulation,
      text: saved.entry ? feederTypeText(saved.entry) : "",
    });
  }
  scheduleCache.set(elements, out);
  return out;
}

/** What a feeder or circuit is built with: its own conductors, else its feeder type's. */
export interface LinkConstruction {
  readonly conductors: ConductorSet | null;
  /** Where the conductors came from. */
  readonly conductorsFrom: "link" | "feeder_type" | "unreadable" | null;
  /** Independently verified fields of a damaged override or type. */
  readonly partial?: PartialInventory;
  /** The feeder type the link names, when the catalog has it. */
  readonly feederType: FeederTypeEntry | null;
  /** A mark the link names that the catalog doesn't have. */
  readonly missingFeederType: string | null;
  readonly unreadableFeederType?: string;
  /** Verified parts of a record that cannot safely be written back. */
  readonly damagedType?: ReturnType<typeof typeReadings>;
}

/** The limits a link edit has (kernel `edit_service_link`), for records that skipped it. */
const inRange = (n: unknown, max: number) => n === undefined || (typeof n === "number" && n > 0 && n <= max);

// A stored adapter record can have fields from a newer writer. Validate the
// known inventory once per immutable record, even on a multi-column schedule.
const storedConductors = conductorSetSchema.loose();
const designs = new WeakMap<object, ElectricalLinkDesign>();

// Missing metal does not change a raceway count or erase a neutral. A bad
// ground role must stay distinct from an omitted role (the legacy EGC).
const fields = conductorSetSchema.shape;
// Older labels can exceed the writer's limit with spaces before the unit.
// Recover only sizes the existing table parser recognizes.
const legacySize = (v: unknown) => typeof v === "string" ? parseConductorSize(v) : null;
const partialInventory = z.looseObject({
  sets: fields.sets.optional().catch(undefined),
  phaseSize: fields.phaseSize.optional().catch(ctx => legacySize(ctx.input) ?? undefined),
  material: fields.material.optional().catch(undefined),
  // Older text can exceed the writer's limit. A nonblank size still
  // marks a neutral on the plan and conflicts with a zero count.
  neutralSize: z.string().trim().min(1).nullish().catch(null),
  groundSize: fields.groundSize.nullable().catch(ctx => legacySize(ctx.input)),
  groundRole: fields.groundRole.nullable().catch(null),
});
type PartialInventory = z.infer<typeof partialInventory>;
// Only a readable object can omit a ground role to mean legacy.
const unknownInventory: PartialInventory = { groundRole: null, groundSize: null, neutralSize: null };

// Check the rest of a type even if its wire cannot serve as a default.
// Only a saved catalog set can declare zero neutrals.
const repairableType = z.looseObject({
  ...storedFeeder.shape,
  // The form can repair a text rating. Calculations use typeReadings.
  ratingA: z.union([z.number(), z.string()]),
  conductors: partialInventory.extend({
    neutralCount: conductorSchema.shape.neutralCount.nullable().catch(null),
  }).catch(unknownInventory),
});
export type FeederTypeDraft = z.infer<typeof repairableType>;
const damagedOverrides = new WeakMap<ElectricalLinkDesign, PartialInventory>();

/** Electrical adapter data supersedes the original fields, including after a clear.
 * Load estimates can also supply just a design, without a stored link. */
export function electricalLinkDesign(link: ServiceLink | Pick<ServiceLink, "electrical" | "design">): ElectricalLinkDesign | undefined {
  if ("trade" in link && linkAdapterId(link) !== "electrical") return undefined;
  const raw = linkDesign(link, "electrical");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const known = designs.get(raw);
  if (known) return known;
  // Adapter records are open. Ignore unreadable values independently so an invalid
  // mark cannot reach catalogKey or hide an otherwise valid breaker and conductors.
  const e = raw as ElectricalLinkDesign;
  const mark = e.feederType;
  const cls = e.loadClass;
  const validMark = mark === undefined || (typeof mark === "string" && mark.trim() !== "");
  const validClass = cls === undefined || typeof cls === "string";
  const validRating = inRange(e.ratingA, 10_000);
  const validFrame = inRange(e.frameA, 10_000);
  const validLength = inRange(e.lengthFt, 100_000);
  const conductors = e.conductors === undefined ? undefined : storedConductors.safeParse(e.conductors);
  if (!conductors && validMark && validClass && validRating && validFrame && validLength) return e;
  const clean = { ...e };
  if (conductors?.success) clean.conductors = conductors.data;
  else {
    if (conductors) damagedOverrides.set(clean, partialInventory.safeParse(e.conductors).data ?? unknownInventory);
    delete clean.conductors;
  }
  if (!validMark) delete clean.feederType;
  if (!validClass) delete clean.loadClass;
  if (!validRating) delete clean.ratingA;
  if (!validFrame) delete clean.frameA;
  if (!validLength) delete clean.lengthFt;
  designs.set(raw, clean);
  return clean;
}

/** Present even when no individual field of the override is usable. */
export function unreadableConductorOverride(link: ServiceLink): PartialInventory | undefined {
  const design = electricalLinkDesign(link);
  return design && damagedOverrides.get(design);
}

/** The phase path can be checked independently of a damaged neutral or ground.
 * Do not use this subset to write a replacement or print the whole inventory. */
export function phaseConductors(built: LinkConstruction): ConductorSet | null {
  if (built.conductors) return built.conductors;
  const { sets, phaseSize, material } = built.partial ?? {};
  return sets && phaseSize && material ? { sets, phaseSize, material } : null;
}

export function linkConstruction(elements: Elements, link: ServiceLink): LinkConstruction {
  const e = electricalLinkDesign(link);
  const mark = e?.feederType ?? null;
  const saved = mark ? storedFeederType(elements, mark) : null;
  const type = {
    feederType: saved?.entry ?? null,
    missingFeederType: saved ? null : mark,
    ...(mark && saved?.partial && { unreadableFeederType: mark }),
    ...(saved?.readings && { damagedType: saved.readings }),
  };
  const own = e?.conductors;
  if (own) return { ...type, conductors: own, conductorsFrom: "link" };
  const override = e && damagedOverrides.get(e);
  const wire = type.feederType?.conductors ?? saved?.readings?.conductors;
  if (!override && wire) return { ...type, conductors: wire, conductorsFrom: "feeder_type" };
  const partial = override ?? saved?.partial;
  if (partial) return { ...type, conductors: null, conductorsFrom: "unreadable", partial };
  return { ...type, conductors: null, conductorsFrom: null };
}

/** Only the catalog can explicitly record a multi-pole set with no neutral. */
export function phaseOnlyType(current: LinkConstruction | null): boolean {
  return current?.conductorsFrom === "feeder_type" && (current.feederType ?? current.damagedType)?.conductors?.neutralCount === 0;
}

/** Resolve the role before replacing a complete conductor set. A new link
 * inherits from its named type. An edit starts from the active construction,
 * including instance overrides. Changing types must not silently change a bond. */
export function resolveConductorReplacement(
  elements: Elements, link: ServiceLink | undefined, mark: string | null | undefined, next: ConductorSet,
): { conductors: ConductorSet } | { unreadable: true } | { unreadableType: string } | { noNeutral: true } | { missingType: string } | { conflictingRole: true } | { unreadableRole: true } | { missingGround: true } | { missingJumper: string | undefined } {
  const current = link && linkConstruction(elements, link);
  if (link && unreadableConductorOverride(link)) return { unreadable: true };
  const target = mark ? storedFeederType(elements, mark) : null;
  const type = target?.entry ?? null;
  if (current?.conductorsFrom === "unreadable" && current.unreadableFeederType && mark === undefined) {
    return { unreadableType: current.unreadableFeederType };
  }
  const sameType = mark === undefined || (type !== null && type === current?.feederType);
  const noNeutral = sameType ? phaseOnlyType(current ?? null) : type?.conductors.neutralCount === 0;
  if (!next.neutralSize && noNeutral) return { noNeutral: true };
  if (mark && target && !type) return { unreadableType: mark };
  if (next.groundRole) return { conductors: next };
  if (mark && !type) return { missingType: mark };
  if (current?.missingFeederType && !current.conductors) return { missingType: current.missingFeederType };
  // Leaving a damaged type still has to preserve its known ground role.
  const saved = current ? current.conductors ?? current.partial : type?.conductors;
  if (saved?.groundRole === null) return { unreadableRole: true };
  if (current && type && (type.conductors.groundRole === "ssbj") !== (saved?.groundRole === "ssbj")) {
    return { conflictingRole: true };
  }
  if (next.groundSize && saved?.groundRole) return { conductors: { ...next, groundRole: saved.groundRole } };
  if (saved?.groundRole === "ssbj") return { missingJumper: saved.groundSize ?? undefined };
  if (!next.groundSize && current?.unreadableFeederType && (saved?.groundSize !== undefined || saved?.groundRole === "egc")) return { missingGround: true };
  return { conductors: next };
}

/** Feeders name a feeder type by mark on the link. */
function feedersNaming(elements: Elements, key: string): CatalogEntryUse[] {
  const out: CatalogEntryUse[] = [];
  for (const el of elementValues(elements)) {
    if (el.kind !== "service_link") continue;
    const mark = electricalLinkDesign(el)?.feederType;
    if (mark && catalogKey(mark) === key) out.push({ id: el.id, name: serviceLinkName(elements, el) });
  }
  return out;
}

export const FEEDER_TYPE_ROW: CatalogEntryTypeRow = {
  type: "feeder_type",
  idPrefix: "feeder",
  label: "Feeder type",
  schema: feederTypeSchema,
  nameOf: (entry) => {
    const mark = (entry as { readonly mark?: unknown }).mark;
    return typeof mark === "string" ? mark : "";
  },
  summary: (entry) => {
    const parsed = feederTypeSchema.safeParse(entry);
    return parsed.success ? feederTypeText(parsed.data) : "";
  },
  trade: () => "electrical",
  references: {
    plural: "feeders",
    find: feedersNaming,
    rename: (el, name) => {
      if (el.kind !== "service_link") return null;
      // Patch the stored record so renaming a mark preserves every other field.
      const raw = linkDesign(el, "electrical");
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
      const electrical = { ...raw, feederType: name };
      return el.design?.["electrical"] !== undefined
        ? { element: { ...el, design: { ...el.design, electrical } } }
        : { element: { ...el, electrical } };
    },
  },
};
