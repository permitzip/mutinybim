/**
 * The add-on's entry points, for code that imports the package: a host, a test, a notebook. A host's script kit can
 * re-export `openings` as is; each entry in `OPENINGS_SCRIPT_ENTRIES` says what the function does, its signature and a
 * worked example, in the shape of the script reference's kit entries. All read only: none edits a model.
 *
 * A sealed script never imports this module. It reaches the same functions as the add-on's reads (`src/reads.ts`):
 * `ctx.read("openings.check" | "openings.check_door" | "openings.read_part" | "openings.records" |
 * "openings.showcase_commands", input)` on a model that pins the add-on, listed by `bim_script_reference` with
 * `target_add_ons: ["openings"]`.
 */
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { doorOf } from "./door-facts";
import { checkOpening, libraryCode, type OpeningCheck, type OpeningInput } from "./library/opening";
import { readPart, type PartReading } from "./library/part-number";
import * as data from "./library/data";
import { openingInputOf, usesLibrary } from "./rules/library";
import { openingsShowcaseCommands, type ShowcaseOptions } from "./showcase";

/** A library record found by its code, with the table it came from. */
export interface LibraryHit {
  readonly table: string;
  readonly record: Readonly<Record<string, unknown>>;
}

// Only the tables: a transpiled module's namespace can carry other members (an `__esModule` flag).
const TABLES = (Object.entries(data) as [string, unknown][]).filter((e): e is [string, readonly Readonly<Record<string, unknown>>[]] => Array.isArray(e[1]));

/**
 * Batch 18 (#437 review): a script gets its own copy of what it reads. The library's rows, a check's component rows
 * and the schedule definition are shared module data, and TypeScript's `readonly` doesn't hold at run time. Cloning
 * here, at the script boundary, keeps the shared data unfrozen for the rules and the kernel, which receive and may
 * normalize some of it, and costs a few dozen small objects per call.
 */
const detached = <T>(v: T): T => structuredClone(v);

/** The add-on's script entry points. */
export const openings = {
  /** The opening check on a selection typed as codes and requirements. */
  check: (input: OpeningInput): OpeningCheck => detached(checkOpening(input)),
  /** The opening check on a door of the model, read from its library fields; null when it isn't a door or fills no library field. */
  checkDoor: (model: ModelState, doorId: string): OpeningCheck | null => {
    const el: BimElement | undefined = model.elements[doorId];
    return el && doorOf(el) && usesLibrary(el) ? detached(checkOpening(openingInputOf(el))) : null;
  },
  /** A part number or model string read segment by segment, saying what each segment means and what it leaves open. */
  readPart: (text: string): PartReading => detached(readPart(text)),
  /** Every library record with this code, in any table (codes are read as the workbook reads them). */
  records: (code: string): readonly LibraryHit[] => {
    // Batch 18 (#437 review): the same reading as `check` (ends trimmed, inner runs of spaces made one, upper case).
    const key = libraryCode(code);
    if (key === "") return [];
    return TABLES.flatMap(([table, rows]) => rows.filter((r) => typeof r.code === "string" && libraryCode(r.code) === key).map((record) => ({ table, record: detached(record) })));
  },
  /** The commands that add the add-on's Showcase sheet on a level. */
  showcaseCommands: (options: ShowcaseOptions): readonly Record<string, unknown>[] => detached(openingsShowcaseCommands(options)),
} as const;

export type OpeningsScriptName = keyof typeof openings;

/** One entry per script entry point: the reference a host's script kit shows for `openings.*`. */
export interface OpeningsScriptEntry {
  readonly name: `openings.${OpeningsScriptName}`;
  readonly summary: string;
  readonly signature: string;
  /** A worked example for host code: the body of a function given `openings` (and, for `checkDoor` and `showcaseCommands`, a `model`). A script uses the matching `ctx.read` instead. */
  readonly example: string;
  readonly topics: readonly string[];
}

export const OPENINGS_SCRIPT_ENTRIES: readonly OpeningsScriptEntry[] = [
  {
    name: "openings.check",
    summary: "Runs the opening library's gates on a selection given as codes and Yes/No/blank requirements. Each result has a gate, a level (hold, unknown or review) and a sentence. There is no pass.",
    signature: "check(input: OpeningInput): OpeningCheck",
    example: 'const r = openings.check({ doorType: "DT-HM-FR-60-SYS", frameType: "FT-HM-FR-60-SYS", hardwareSet: "HW-AC-STC46-98-9975-PANIC", securityType: "SEC-NONE", fire: "yes", fireRating: "60 min", egress: "yes" });\nreturn r.status + ": " + r.results.map((x) => x.gate).join(", ");',
    topics: ["door hardware", "opening check", "fire door", "egress"],
  },
  {
    name: "openings.checkDoor",
    summary: "The same check on a door of the model, read from its \"Opening library (Openings)\" fields. Null for an element that isn't a door, or a door that fills no library field.",
    signature: "checkDoor(model: ModelState, doorId: string): OpeningCheck | null",
    example: 'const r = openings.checkDoor(model, "op-door-3");\nreturn r ? r.results.filter((x) => x.level === "unknown").map((x) => x.text) : [];',
    topics: ["door hardware", "door check", "weathering"],
  },
  {
    name: "openings.readPart",
    summary: "Reads a hardware part number or model string, segment by segment: what each segment means in the workbook, and what it leaves open. It reads; it never corrects a model string.",
    signature: "readPart(text: string): PartReading",
    example: 'const p = openings.readPart("L9080P 06A");\nreturn p.segments.map((s) => s.text + " = " + (s.meaning ?? "?")).join("; ");',
    topics: ["part number", "lockset", "model string"],
  },
  {
    name: "openings.records",
    summary: "Finds every library record with a code, in any of the library's tables, with the table's name.",
    signature: "records(code: string): readonly { table: string; record: Record<string, unknown> }[]",
    example: 'return openings.records("WT-HM-EXT-NORMAL").map((h) => h.table + ": " + String(h.record.description));',
    topics: ["opening library", "weathering set", "hardware set", "door type"],
  },
  {
    name: "openings.showcaseCommands",
    summary: "The commands that add the add-on's Showcase sheet: three made-up doors in a 1-hour wall, wired to the library and to hardware sets, with the door hardware schedule on sheet OP-101. Run them in a pack set holding the add-on and Architecture. Pass the model's elements: the example rating and exit tables go in only for a table type the model has none of.",
    signature: 'showcaseCommands(options: { levelId: string; origin?: { x: number; y: number }; idPrefix?: string; tables?: "if_missing" | "never"; elements?: Record<string, BimElement> }): readonly Record<string, unknown>[]',
    example: 'const cmds = openings.showcaseCommands({ levelId: "L1", elements: model.elements });\nreturn cmds.map((c) => String(c.type));',
    topics: ["showcase", "sheet", "door hardware schedule"],
  },
];
