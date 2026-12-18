import { parseJurisdiction, usStateOf, type JurisdictionId } from "@permitzip/bim-kernel";
import { NEC_EDITIONS, type NecEditionYear } from "./nec/pack";

/**
 * Which NEC edition a jurisdiction has adopted, copied from the Code Map
 * skill's adoption reference (dotclaude plugins/permitzip-core/skills/codemap/
 * data/jurisdiction-codes.json, _last_updated 2026-02-18). The electrical
 * rows feed the NEC pack; `CODE_ADOPTIONS` below carries every code book
 * (plumbing and fuel gas feed the IPC / IFGC packs). A state not listed
 * returns null: the caller must say which edition applies rather than get a
 * guessed default.
 */
export interface ElectricalAdoption {
  readonly state: string;
  readonly stateName: string;
  readonly codeName: string;
  readonly nec: NecEditionYear;
  readonly effectiveDate: string;
  readonly localAmendments: boolean;
  readonly note: string | null;
}

export const ELECTRICAL_ADOPTIONS_SOURCE = "PermitZIP Code Map jurisdiction-codes.json (last updated 2026-02-18)";

export const ELECTRICAL_ADOPTIONS: Readonly<Record<string, ElectricalAdoption>> = {
  VA: { state: "VA", stateName: "Virginia", codeName: "Virginia Electrical Code", nec: "2020", effectiveDate: "2024-01-18", localAmendments: false, note: "NEC as amended by Virginia" },
  MD: { state: "MD", stateName: "Maryland", codeName: "Maryland Electrical Code", nec: "2020", effectiveDate: "2024-03-21", localAmendments: true, note: "Maryland permits county-level amendments; check the local code" },
  DC: { state: "DC", stateName: "District of Columbia", codeName: "DC Electrical Code", nec: "2020", effectiveDate: "2024-05-01", localAmendments: true, note: "DC adopts with DC-specific amendments (DCMR Title 12)" },
};

/** A discipline's code book as the Code Map lists it. */
export const KNOWN_CODE_DISCIPLINES = ["building", "mechanical", "plumbing", "electrical", "energy", "fuel_gas"] as const;
/** The Code Map's disciplines, then any a pack's code family adds (`structural`): an open string. */
export type CodeDiscipline = (typeof KNOWN_CODE_DISCIPLINES)[number] | (string & {});

export interface CodeBookAdoption {
  readonly state: string;
  readonly stateName: string;
  readonly discipline: CodeDiscipline;
  /** "Virginia Plumbing Code" */
  readonly codeName: string;
  /** "VPC": the name deliverables use. */
  readonly shortName: string;
  /** "2021 IPC" */
  readonly baseModelCode: string;
  readonly editionYear: string;
  readonly effectiveDate: string;
  readonly localAmendments: boolean;
  readonly note: string | null;
}

/**
 * Every code book the Code Map file lists, per state (same source and date as
 * the electrical rows above). Maryland and DC list no fuel gas code: a fuel
 * gas calc there must be told the edition.
 */
export const CODE_ADOPTIONS: Readonly<Record<string, readonly CodeBookAdoption[]>> = {
  VA: [
    { state: "VA", stateName: "Virginia", discipline: "building", codeName: "Virginia Uniform Statewide Building Code", shortName: "USBC", baseModelCode: "2021 IBC", editionYear: "2021", effectiveDate: "2024-01-18", localAmendments: false, note: "Virginia prohibits local amendments to the USBC (101.3)" },
    { state: "VA", stateName: "Virginia", discipline: "mechanical", codeName: "Virginia Mechanical Code", shortName: "VMC", baseModelCode: "2021 IMC", editionYear: "2021", effectiveDate: "2024-01-18", localAmendments: false, note: null },
    { state: "VA", stateName: "Virginia", discipline: "plumbing", codeName: "Virginia Plumbing Code", shortName: "VPC", baseModelCode: "2021 IPC", editionYear: "2021", effectiveDate: "2024-01-18", localAmendments: false, note: "2021 IPC as amended by Virginia" },
    { state: "VA", stateName: "Virginia", discipline: "electrical", codeName: "Virginia Electrical Code", shortName: "VEC", baseModelCode: "2020 NEC", editionYear: "2020", effectiveDate: "2024-01-18", localAmendments: false, note: "NEC as amended by Virginia" },
    { state: "VA", stateName: "Virginia", discipline: "energy", codeName: "Virginia Energy Conservation Code", shortName: "VECC", baseModelCode: "2021 IECC", editionYear: "2021", effectiveDate: "2024-01-18", localAmendments: false, note: null },
    { state: "VA", stateName: "Virginia", discipline: "fuel_gas", codeName: "Virginia Fuel Gas Code", shortName: "VFGC", baseModelCode: "2021 IFGC", editionYear: "2021", effectiveDate: "2024-01-18", localAmendments: false, note: "Statewide only; use \"VFGC\" in deliverables, never \"IFGC\"" },
  ],
  MD: [
    { state: "MD", stateName: "Maryland", discipline: "building", codeName: "Maryland Building Performance Standards", shortName: "MBPS", baseModelCode: "2021 IBC", editionYear: "2021", effectiveDate: "2024-03-21", localAmendments: true, note: "Maryland permits county-level amendments; check the local code" },
    { state: "MD", stateName: "Maryland", discipline: "mechanical", codeName: "Maryland Mechanical Code", shortName: "MMC", baseModelCode: "2021 IMC", editionYear: "2021", effectiveDate: "2024-03-21", localAmendments: true, note: null },
    { state: "MD", stateName: "Maryland", discipline: "plumbing", codeName: "Maryland Plumbing Code", shortName: "MPC", baseModelCode: "2021 IPC", editionYear: "2021", effectiveDate: "2024-03-21", localAmendments: true, note: "Maryland permits county-level amendments; check the local code" },
    { state: "MD", stateName: "Maryland", discipline: "electrical", codeName: "Maryland Electrical Code", shortName: "MEC", baseModelCode: "2020 NEC", editionYear: "2020", effectiveDate: "2024-03-21", localAmendments: true, note: null },
    { state: "MD", stateName: "Maryland", discipline: "energy", codeName: "Maryland Energy Conservation Code", shortName: "MECC", baseModelCode: "2021 IECC", editionYear: "2021", effectiveDate: "2024-03-21", localAmendments: true, note: null },
  ],
  DC: [
    { state: "DC", stateName: "District of Columbia", discipline: "building", codeName: "DC Construction Code", shortName: "DCCC", baseModelCode: "2021 IBC", editionYear: "2021", effectiveDate: "2024-05-01", localAmendments: true, note: "DC-specific amendments (DCMR Title 12)" },
    { state: "DC", stateName: "District of Columbia", discipline: "mechanical", codeName: "DC Mechanical Code", shortName: "DCMC", baseModelCode: "2021 IMC", editionYear: "2021", effectiveDate: "2024-05-01", localAmendments: true, note: null },
    { state: "DC", stateName: "District of Columbia", discipline: "plumbing", codeName: "DC Plumbing Code", shortName: "DCPC", baseModelCode: "2021 IPC", editionYear: "2021", effectiveDate: "2024-05-01", localAmendments: true, note: "DC-specific amendments (DCMR Title 12)" },
    { state: "DC", stateName: "District of Columbia", discipline: "electrical", codeName: "DC Electrical Code", shortName: "DCEC", baseModelCode: "2020 NEC", editionYear: "2020", effectiveDate: "2024-05-01", localAmendments: true, note: null },
    { state: "DC", stateName: "District of Columbia", discipline: "energy", codeName: "DC Energy Conservation Code", shortName: "DCECC", baseModelCode: "2021 IECC", editionYear: "2021", effectiveDate: "2024-05-01", localAmendments: true, note: "With DC Appendix; stricter than base IECC" },
  ],
};

/**
 * The adoption tables' key for a place (round 10, C10): any jurisdiction id,
 * its key, or a stored two-letter state, read tolerantly. The tables list US
 * states today, so a place outside the US (or a US place with no state)
 * finds no row and the caller says which edition applies.
 */
export function adoptionTableKey(place: string | JurisdictionId): string | null {
  return usStateOf(parseJurisdiction(place));
}

/** The jurisdiction an adoption row speaks for. */
export function adoptionJurisdiction(row: { readonly state: string }): JurisdictionId {
  return { country: "US", subdivision: `US-${row.state}` };
}

/** The code book a place adopted for a discipline, or null when the Code Map lists none. */
export function codeBookFor(place: string | JurisdictionId, discipline: CodeDiscipline): CodeBookAdoption | null {
  const key = adoptionTableKey(place);
  return key ? (CODE_ADOPTIONS[key]?.find((c) => c.discipline === discipline) ?? null) : null;
}

/** A project's adopted code for any discipline, as Code Study records it (content.project_adopted_codes). */
export interface ProjectCodeAdoption {
  readonly codeName: string;
  readonly edition: string;
  readonly status: "confirmed" | "unconfirmed";
}

/** The model-code year an adopted code names ("2021 IPC", "Virginia Plumbing Code 2021"), or null. */
export function modelYearFromAdoption(adoption: ProjectCodeAdoption): string | null {
  return `${adoption.edition} ${adoption.codeName}`.match(/\b(?:19|20)\d{2}\b/)?.[0] ?? null;
}

export function adoptionFor(place: string | JurisdictionId): ElectricalAdoption | null {
  const key = adoptionTableKey(place);
  return key ? (ELECTRICAL_ADOPTIONS[key] ?? null) : null;
}

export function isNecYear(value: string): value is NecEditionYear {
  return (NEC_EDITIONS as readonly string[]).includes(value);
}

/** A project's adopted electrical code as Code Study records it (content.project_adopted_codes, discipline electrical). */
export interface ProjectElectricalAdoption {
  readonly codeName: string;
  readonly edition: string;
  readonly status: "confirmed" | "unconfirmed";
  /** The model code the record names beside its label ("CSA C22.1"), when it has one. */
  readonly instrument?: string;
  /** Where the project is, when the record says. Only tells apart short names two places share ("CEC"). */
  readonly jurisdiction?: JurisdictionId | string;
}

const NEC_NAME = /^(?:NEC|NFPA\s*70|National Electrical Code)(?:\s+((?:19|20)\d{2}))?$/i;

/** A text that is the NEC's name and nothing else, with the year when it gives one ("NEC 2023", "NFPA 70"); null for any other text. */
export function necNameOnly(text: string): { readonly year: string | null } | null {
  const match = NEC_NAME.exec(text);
  return match ? { year: match[1] ?? null } : null;
}

const NAMES_NEC = /\bNEC\b|\bNFPA[\s-]*70\b|National Electrical Code/i;

/**
 * Wiring standards that are not the NEC, by the number or full title they are
 * published under. Names only: MutinyBIM holds no values from them. A code
 * missing here is not recognized and keeps the older reading (a year in its
 * name picks the NEC edition), so a US state or city code is never caught.
 */
const OTHER_WIRING_STANDARDS: readonly RegExp[] = [
  /\bC22\.1\b|Canadian Electrical Code|Ontario Electrical Safety Code/i, // Canada
  /\bI\.?\s?S\.?\s*10101\b|\bET\s*101\b|National Rules for Electrical Installations/i, // Ireland
  /\bBS\s*7671\b|\bIET Wiring Regulations\b/i, // United Kingdom
  /\b60364\b/, // IEC 60364, HD 60364 and their national editions
  /\bVDE\s*0100\b/i, // Germany
  /\bC\s?15-100\b/i, // France
  /\bNZS\s*3000\b/i, // Australia and New Zealand
  /\bNEN\s*1010\b/i, // Netherlands
  /\bNEK\s*400\b/i, // Norway
  /\bCEI\s*64-8\b/i, // Italy
  /\bSANS\s*10142\b/i, // South Africa
];

/** "CEC" is the Canadian code's short name, and also California's, Chicago's and others' for codes based on the NEC. */
const CEC = /^CEC\b/i;
const US_CEC_PLACE = /California|Chicago|Colorado|Connecticut/i;

/**
 * The project's recorded electrical code in its own words, when it clearly
 * isn't the NEC; null when it is the NEC, or when nobody can tell from the
 * name (a state code with no adoption on file). The one place that decides
 * it: the calcs, script reads, panel view and printed schedules all ask here.
 *
 * Clearly not the NEC: the recorded name, instrument or edition names a
 * standard in the list above, and that text doesn't name the NEC as well.
 * "CEC" alone could be either, so it counts only for a project in Canada, or
 * when its year has no NEC tables here and the project isn't in the US. A
 * "CEC 2023" with no place on record keeps its result.
 */
export function recordedCodeOutsideNec(adoption: ProjectElectricalAdoption): string | null {
  const name = adoption.codeName.trim();
  const edition = adoption.edition.trim();
  const instrument = adoption.instrument?.trim() ?? "";
  const texts = [name, instrument, edition];
  const country = parseJurisdiction(adoption.jurisdiction)?.country;
  const inUs = country === "US" || texts.some((t) => US_CEC_PLACE.test(t));
  const year = necYearFromAdoption(adoption);
  const cecIsCanadian = country === "CA" || (!inUs && year !== null && "unsupported" in year);
  const other = (text: string) => !NAMES_NEC.test(text) && (OTHER_WIRING_STANDARDS.some((s) => s.test(text)) || (cecIsCanadian && CEC.test(text)));
  if (!texts.some(other)) return null;
  // A record with no name of its own reads as "NEC" by default; the text that names the standard speaks for it.
  const label = NAMES_NEC.test(name) ? (other(instrument) ? instrument : edition) : name;
  const withInstrument = instrument && !label.includes(instrument) && !NAMES_NEC.test(instrument) ? `${label} (${instrument})` : label;
  return edition && !withInstrument.includes(edition) ? `${withInstrument} ${edition}` : withInstrument;
}

/** What every surface says about a recorded code MutinyBIM has no tables for (`recordedCodeOutsideNec`). */
export function noTablesForCode(code: string): string {
  return `This project's electrical code is ${code}. MutinyBIM has no tables for it.`;
}

/** What is said beside a result run under an NEC edition somebody asked for, on a project recorded under another code. */
export function notTheRecordedCode(code: string): string {
  return `This project's electrical code is ${code}, not the NEC.`;
}

/**
 * The NEC year a project's adopted electrical code names: "2020", "2020 NEC",
 * or a state code whose name or edition carries the year. A year this pack
 * doesn't cover comes back as `unsupported` so the caller can say so.
 */
export function necYearFromAdoption(adoption: ProjectElectricalAdoption): { readonly year: NecEditionYear } | { readonly unsupported: string } | null {
  const years = `${adoption.edition} ${adoption.codeName}`.match(/\b(19|20)\d{2}\b/g) ?? [];
  const year = years[0];
  if (!year) return null;
  return isNecYear(year) ? { year } : { unsupported: year };
}
