// SPDX-License-Identifier: Apache-2.0
import {
  CODE_OF_RECORD_KEY,
  codesOfRecord,
  elementsOfKind,
  jurisdictionWithin,
  jurisdictionWords,
  JURISDICTION_KEY,
  parseJurisdiction,
  readRecordedCode,
  type ModelState,
} from "@permitzip/bim-kernel";
import { PROVISION_SET_POINT, type PackSet, type ProvisionSetRow } from "@permitzip/bim-pack/runtime";

type ProvisionSet = ProvisionSetRow["set"];
type Model = Pick<ModelState, "elements">;

export interface ProvisionChoice {
  readonly chosen: ProvisionSet;
  /** Base first. */
  readonly chain: readonly ProvisionSet[];
  /** The place the chosen set is for, in words. Null when it is for no place in particular. */
  readonly jurisdiction: string | null;
  /** Anything a reviewer should know about the choice. */
  readonly notes: readonly string[];
}

/** A set down to the base, with the code and place it is for: its own words, else those of the set it amends. */
interface Candidate {
  readonly set: ProvisionSet;
  /** Base first. */
  readonly chain: readonly ProvisionSet[];
  readonly instrument: string;
  readonly edition: string;
  readonly jurisdiction: string | undefined;
}

const bare = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Null when a set doesn't come down to the base. */
function candidateOf(set: ProvisionSet, byId: ReadonlyMap<string, ProvisionSet>, baseId: string): Candidate | null {
  const chain: ProvisionSet[] = [];
  let at: ProvisionSet | undefined = set;
  while (at && !chain.includes(at)) {
    chain.unshift(at);
    if (at.id === baseId) {
      const own = [...chain].reverse();
      return {
        set,
        chain,
        instrument: own.find((s) => s.instrument !== undefined)?.instrument ?? "",
        edition: own.find((s) => s.edition !== undefined)?.edition ?? "",
        jurisdiction: own.find((s) => s.jurisdiction !== undefined)?.jurisdiction,
      };
    }
    at = "base" in at ? byId.get(at.base) : undefined;
  }
  return null;
}

/** Every place the project records. More than one means nobody has said which applies. */
function recordedPlaces(elements: Model["elements"]): readonly string[] {
  const places = elementsOfKind(elements, "determination").flatMap(({ determination: d }) =>
    d.key === JURISDICTION_KEY && d.status === "recorded" && d.subject.kind === "model" && typeof d.value === "string" && d.value.trim() ? [d.value.trim()] : [],
  );
  return [...new Set(places)];
}

type RecordedCode = NonNullable<ReturnType<typeof readRecordedCode>>;

/** The code that governs these limits, from the first of `disciplines` the project records. "unclear" when that record can't be read as one code. */
function governingCode(elements: Model["elements"], disciplines: readonly string[], sets: readonly Candidate[]): RecordedCode | "unclear" | null {
  for (const discipline of disciplines) {
    const code = readRecordedCode(elements, discipline);
    if (code) {
      // The building code can be one for other occupancies (IBC), which says nothing here.
      const instrument = bare(code.code?.instrument ?? code.label);
      if (discipline !== "building" || sets.some((s) => s.instrument && instrument.startsWith(bare(s.instrument)))) return code;
      continue;
    }
    const recorded = elementsOfKind(elements, "determination").some(
      ({ determination: d }) => d.key === `${CODE_OF_RECORD_KEY}.${discipline}` && d.status === "recorded" && d.subject.kind === "model",
    );
    if (recorded) return "unclear";
  }
  return null;
}

/** A record may split a code into instrument and edition, or write both in either one ("IECC 2021"). */
const isCode = (c: RecordedCode, set: Candidate): boolean => {
  const [i, e] = [bare(set.instrument), bare(set.edition)];
  const [instrument, edition] = [bare(c.code?.instrument ?? c.label), bare(c.code?.edition ?? c.edition ?? "")];
  const whole = [i + e, e + i];
  return whole.includes(instrument) ? ["", e, ...whole].includes(edition) : instrument === i && [e, ...whole].includes(edition);
};

const codeWords = (c: RecordedCode): string => (c.code ? `${c.code.instrument} ${c.code.edition}` : [c.label, c.edition && !c.label.includes(c.edition) ? c.edition : ""].filter(Boolean).join(" "));

/** How closely a place falls within the one a set is for, or null when it doesn't. A named city is closer than its state. */
function placeFit(place: string | undefined, setPlace: string): number | null {
  if (place === undefined) return null;
  const [inner, outer] = [parseJurisdiction(place), parseJurisdiction(setPlace)];
  if (!inner || !outer) return bare(place) === bare(setPlace) ? 1 : null;
  return jurisdictionWithin(inner, outer) ? 1 + [outer.subdivision, outer.locality, outer.authority].filter(Boolean).length : null;
}

/**
 * The amended set for this project's recorded code and place, and what to say
 * about the choice. An amendment is used only when the project names it, or is
 * in its jurisdiction under its code. Registration order never decides.
 */
function chooseSet(model: Model | null, disciplines: readonly string[], base: Candidate, amended: readonly Candidate[]): { readonly chosen: Candidate; readonly notes: readonly string[] } {
  if (!model) return { chosen: base, notes: [] };
  const places = recordedPlaces(model.elements);
  if (places.length > 1) return { chosen: base, notes: [`The project records more than one jurisdiction (${places.join(", ")}), so no local amendment is applied.`] };

  const code = governingCode(model.elements, disciplines, [base, ...amended]);
  if (code === "unclear") return { chosen: base, notes: ["The project's code of record for these limits is recorded more than once or is incomplete, so no local amendment is applied."] };

  const codes = codesOfRecord(model.elements).filter((c) => readRecordedCode(model.elements, c.discipline) !== null);
  const named = amended.filter((s) => codes.some((c) => c.amendment && bare(c.amendment.id) === bare(s.set.id)));
  const adopter = code?.code?.jurisdiction;
  const fits = amended.flatMap((set) => {
    if (code && !isCode(code, set)) return [];
    // A set for no place in particular is another code's: it needs that code recorded, not the base it starts from.
    if (set.jurisdiction === undefined) return code && !isCode(code, base) ? [{ set, fit: 0 }] : [];
    const place = places[0] ?? (adopter ? [adopter.country, adopter.subdivision, adopter.locality].filter(Boolean).join("/") : undefined);
    const fit = placeFit(place, set.jurisdiction);
    return fit === null ? [] : [{ set, fit }];
  });
  const best = Math.max(...fits.map((f) => f.fit));
  const closest = named.length > 0 ? named : fits.filter((f) => f.fit === best).map((f) => f.set);
  // A set that amends another of these already includes it.
  const top = closest.filter((s) => !closest.some((o) => o !== s && o.chain.includes(s.set)));
  const [one] = top;
  if (one && top.length === 1) return { chosen: one, notes: [] };
  if (top.length > 1) return { chosen: base, notes: [`${top.map((s) => s.set.label).join(" and ")} both fit this project, so neither is applied. Name one as the amendment on its code of record.`] };

  const notes: string[] = [];
  if (code && !isCode(code, base)) notes.push(`The project records ${codeWords(code)}, and no limits for it are loaded here.`);
  if (places.length === 0 && amended.length > 0) notes.push("The project records no jurisdiction and names no amendment, so no local amendment is applied.");
  return { chosen: base, notes };
}

/**
 * `base`, or the add-on amendment of it in `vocabulary` for the model's
 * recorded code of record and jurisdiction. `disciplines` says whose code of
 * record governs, first choice first. Without a model, `base`.
 */
export function chooseProvisionSet(packSet: PackSet, model: Model | null, vocabulary: string, disciplines: readonly string[], base: ProvisionSet): ProvisionChoice {
  const registered = packSet
    .items(PROVISION_SET_POINT)
    .filter((row) => row.vocabulary === vocabulary && row.set.id !== base.id)
    .map((row) => row.set);
  const byId = new Map([base, ...registered].map((set) => [set.id, set] as const));
  const unamended: Candidate = { set: base, chain: [base], instrument: base.instrument ?? "", edition: base.edition ?? "", jurisdiction: base.jurisdiction };
  const { chosen, notes } = chooseSet(model, disciplines, unamended, registered.flatMap((set) => candidateOf(set, byId, base.id) ?? []));
  const place = parseJurisdiction(chosen.jurisdiction);
  return { chosen: chosen.set, chain: chosen.chain, jurisdiction: place ? jurisdictionWords(place) : chosen.jurisdiction ?? null, notes };
}

/** The numbers a chain states, each amendment over the sets below it. */
export function chainParameters(chain: readonly ProvisionSet[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const layer of chain) {
    const stated = "base" in layer ? layer.changes.flatMap((c) => (c.change === "parameter" ? [c] : [])) : layer.parameters ?? [];
    for (const { name, value } of stated) {
      if (typeof value === "number") out.set(name, value);
    }
  }
  return out;
}
