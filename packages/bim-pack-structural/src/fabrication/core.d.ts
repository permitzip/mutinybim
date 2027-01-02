// SPDX-License-Identifier: Apache-2.0
// What `core.js` takes and gives. Millimeters and kilograms.
import type { KeptMark, SheetIssue } from "./frame-record";
import type { Fastening, RodHardware } from "./frame-request";
import type { Bill, TitleBlockText } from "./sheet-template.js";
export interface CoreSection {
  readonly depth: number; readonly flangeWidth: number; readonly webThickness: number; readonly flangeThickness: number; readonly rootRadius: number; readonly massKgPerM: number;
}
export type CorePoint = readonly [number, number, number];
export interface CoreMember {
  readonly id: string; readonly type: "beam" | "column"; readonly name: string; readonly profile: string; readonly material: string;
  readonly start: CorePoint; readonly end: CorePoint; readonly rotation: number; readonly position: "top" | "middle"; readonly phase: 1;
  readonly holes: readonly never[]; readonly cuts: readonly never[];
}
type CoreSettings = Readonly<Record<string, number | string>>;
export type CoreConnection =
  | { readonly id: string; readonly type: "sheartab" | "endplate" | "clipangle" | "moment"; readonly beam: string; readonly end: "start" | "end"; readonly column: string; readonly params: CoreSettings }
  | { readonly id: string; readonly type: "splice"; readonly a: string; readonly aEnd: "start" | "end"; readonly b: string; readonly params: CoreSettings }
  | { readonly id: string; readonly type: "baseplate"; readonly column: string; readonly params: CoreSettings };
/** A section the caller read: its own contour in the piece's axes, outside first and counter-clockwise, with the sizes its kind has. */
export interface CoreProfile {
  readonly name: string; readonly kind: string; readonly family: "model"; readonly source: "model"; readonly loops: readonly (readonly (readonly [number, number])[])[];
  readonly area: number; readonly perimeter: number; readonly massPub: number; readonly massFrom: string; readonly digest: string;
  /** What is not known of its real contour. No machine file is written with it. */
  readonly inexact?: string;
  /** What a published table leaves out of its contour, for the sheet to say. */
  readonly simplified?: string;
  readonly d?: number; readonly bf?: number; readonly tw?: number; readonly tf?: number; readonly h?: number; readonly b?: number; readonly t?: number; readonly D?: number;
  readonly r?: number; readonly toe?: number; readonly slope?: number; readonly ro?: number; readonly ri?: number;
}
export interface CoreLevel { readonly name: string; readonly z: number }
export interface CoreGrid { readonly label: string; readonly at: number }
export interface CoreState {
  /** The model's own name. IDs in the IFC file come from it, so they are the same from one export to the next. */
  readonly name?: string;
  /** How far to either side of its grid line an elevation shows members. */
  readonly elevDepth?: number;
  readonly members: readonly CoreMember[]; readonly connections: readonly CoreConnection[];
  readonly footings: readonly never[]; readonly stairs: readonly never[]; readonly bolts: readonly never[]; readonly profiles: readonly CoreProfile[]; readonly plant: readonly never[]; readonly levels: readonly CoreLevel[];
  readonly grids: { readonly x: readonly CoreGrid[]; readonly y: readonly CoreGrid[] }; readonly phases: readonly { readonly n: 1; readonly name: string }[]; readonly numbering: { readonly perPhase: false }; readonly issues: readonly never[]; readonly seq: 1;
}
export interface CoreHole { readonly x: number; readonly y: number; readonly diameter: number; readonly face: string; readonly round: boolean; readonly world: CorePoint }
export interface CorePart {
  readonly id: string; readonly connection: string | null; readonly type: string; readonly profile: string; readonly material: string; readonly lengthMm: number; readonly weightKg: number;
  readonly thicknessMm: number | null; readonly widthMm: number | null; readonly cuts: number; readonly holes: readonly CoreHole[];
}
export interface CoreMark { readonly mark: string; readonly type: string; readonly profile: string; readonly material: string; readonly lengthMm: number; readonly count: number; readonly ids: readonly string[] }
export type CoreSheet = { readonly mark: string; readonly pdf: Uint8Array; readonly nc1: string; readonly refused?: undefined } | { readonly mark: string; readonly refused: string };
export interface CoreResult {
  readonly errors: readonly string[];
  readonly warnings: readonly { readonly ref: string; readonly text: string }[];
  readonly faces: readonly { readonly connection: string; readonly face: string }[];
  readonly parts: readonly CorePart[];
  readonly bolts: readonly { readonly diameter: number; readonly length: number; readonly grip: number; readonly grade: string }[];
  readonly welds: readonly { readonly kind: string; readonly size: number; readonly length: number; readonly between: readonly string[]; readonly where: string }[];
  readonly marks: readonly CoreMark[];
  readonly sheets: { readonly beam: CoreSheet; readonly plate: CoreSheet } | null;
  readonly lists: string;
  readonly missingText: readonly string[];
}
/** The settings each kind of connection has. The adapter gives every one, so none of the copied code's own values is ever used. */
export const CONNECTION_SETTINGS: Readonly<Record<CoreConnection["type"], readonly string[]>>;
export const SHEAR_PLATE_SETTINGS: readonly string[];
export function coreSection(name: string): CoreSection | null;
export function runCore(request: { readonly state: CoreState; readonly beamId: string; readonly units: "mm" | "ftin"; readonly paper: string; readonly label: string; readonly note: string; readonly origin: string; readonly date: string | null; readonly modelRevision: number }): CoreResult;

export type IfcProperty = readonly [name: string, type: "IFCLABEL" | "IFCPOSITIVELENGTHMEASURE" | "IFCCOUNTMEASURE" | "IFCINTEGER", value: string | number];
export interface IfcFacts {
  /** How far the building stands turned in the model, counterclockwise. */
  readonly turnDeg: number;
  /** Of the whole file: the model, its revision and the issue. */
  readonly project: readonly IfcProperty[];
  /** More properties of an element, by its ID and the set they go in. */
  readonly about: readonly { readonly id: string; readonly sets: readonly (readonly [set: string, properties: readonly IfcProperty[]])[] }[];
  /** What kind of part each plate or angle is. */
  readonly kinds: readonly (readonly [id: string, kind: string])[];
  /** The main piece of the assembly a shop bolt or a weld goes out with. */
  readonly shipsWith: readonly (readonly [id: string, main: string])[];
  readonly holes: readonly { readonly id: string; readonly piece: string; readonly at: CorePoint; readonly bolt: string; readonly type: string | null }[];
  readonly joints: readonly { readonly id: string; readonly kind: string; readonly relating: string; readonly related: string; readonly by: readonly string[] }[];
  /** The GlobalId of everything in the file that has an ID of its own, by that ID. */
  readonly globalIds: readonly (readonly [id: string, globalId: string])[];
}
/** One value of a line in an IFC file, as it is written there. */
export type IfcValue = null | undefined | string | number | { readonly ref: number } | { readonly enum: string } | { readonly typed: string; readonly value: IfcValue } | { readonly derived: true } | readonly IfcValue[];
export interface IfcFileText {
  readonly header: { readonly schema: readonly string[] }; readonly fileSchema: string;
  readonly has: (id: number) => boolean; readonly type: (id: number) => string | null;
  readonly attr: (id: number, name: string) => IfcValue; readonly params: (id: number) => readonly IfcValue[] | null;
  readonly ofType: (type: string, withSubtypes?: boolean) => readonly number[];
  readonly inverse: (relation: string, attribute: string) => ReadonlyMap<number, readonly number[]>;
}
export function openIfc(text: string): IfcFileText;
export function ifcFaults(file: IfcFileText): readonly { readonly id: number; readonly text: string }[];
export interface InformationResult { readonly name: string; readonly applicable: number; /** Nothing in the file is what it is about, and it asks for at least one. */ readonly lacking: boolean; readonly versionMismatch: boolean; readonly failures: readonly { readonly id: number; readonly name: string; readonly facets: readonly { readonly asks: string; readonly code: string; readonly found: readonly string[] }[] }[] }
export function checkInformation(requirements: string, file: IfcFileText): readonly InformationResult[];
export interface FrameCoreRequest {
  readonly state: CoreState;
  /** Members that are built and then left out of every mark, sheet, machine file and list. */
  readonly withheld: readonly string[];
  /** What the 3D model file says of the job beside its shapes. */
  readonly facts: IfcFacts;
  /** Whether a plan can be read. Where it cannot, its members are drawn on two. */
  readonly legible: (pdf: Uint8Array) => boolean;
  /** Each member's name in the model. */
  readonly names: readonly (readonly [id: string, name: string])[];
  readonly units: "mm" | "ftin"; readonly paper: string; readonly label: string; readonly note: string; readonly modelRevision: number;
  /** Lines saying what is left out, for every sheet and for the lists. */
  readonly gaps: readonly string[]; readonly listGaps: readonly string[];
  readonly date: string | null;
  /** The levels the elevations show. None makes no elevation. */
  readonly erection: readonly CoreLevel[];
  /** What the request states for the title blocks. */
  readonly titleBlock: TitleBlockText;
  /** By connection: what its design states of its bolts or rods beside their size. */
  readonly hardware: ReadonlyMap<string, Fastening & RodHardware & { /** What the sheet says of the room around the bolts. */ readonly room?: readonly string[] }>;
  /** Degrees clockwise from plan north to true north, or null where the model does not say. */
  readonly north: number | null;
  /** How far the job's own axes are turned from the model's, counterclockwise. */
  readonly turnDeg: number;
  readonly issue: { readonly revision: string; readonly date: string; readonly note: string } | null;
  readonly previous: { readonly sheets: readonly SheetIssue[]; readonly marks: readonly KeptMark[] } | null;
}
export interface FrameCoreBolt { readonly connection: string; readonly kind: string; readonly diameter: number; readonly length: number; readonly grip: number; readonly grade: string; readonly head: CorePoint; readonly axis: CorePoint; /** Put in before the piece leaves the shop. */ readonly shop: boolean }
export interface FrameCoreWeld { readonly connection: string; readonly kind: string; readonly size: number; readonly length: number; readonly between: readonly string[]; readonly both: boolean; readonly around: boolean }
export interface FrameCoreSheet { readonly id: string; readonly kind: "assembly" | "plan" | "elevation" | "field" | "anchor"; readonly name: string; readonly number: string; readonly title: string; readonly scale: string; readonly rev: string; readonly changed: boolean; readonly date: string; readonly rods: readonly (readonly string[])[] | null; readonly pdf: Uint8Array }
export interface FrameCoreAssembly { readonly mark: string; readonly main: string; readonly members: readonly string[]; readonly count: number; readonly weightKg: number; readonly ids: readonly string[] }
export interface FrameCoreResult extends Pick<CoreResult, "errors" | "warnings" | "faces" | "parts" | "marks" | "lists" | "missingText"> {
  /** Where each piece starts and its middle is, and its own axes: along it, across it and up through its depth. */
  readonly placed: readonly { readonly id: string; readonly start: CorePoint; readonly middle: CorePoint; readonly x: CorePoint; readonly u: CorePoint; readonly v: CorePoint }[];
  readonly bolts: readonly FrameCoreBolt[];
  readonly welds: readonly FrameCoreWeld[];
  /** Pieces that run into each other. */
  readonly clashes: readonly { readonly a: string; readonly b: string; readonly depthMm: number }[];
  readonly assemblies: readonly FrameCoreAssembly[];
  readonly copes: readonly { readonly id: string; readonly end: string; readonly side: string; readonly length: number; readonly depth: number; readonly radius: number }[];
  readonly pieces: readonly ({ readonly mark: string; readonly pdf: Uint8Array; readonly rev: string; /** Null with `refusedNc1` where no machine file can be right. */ readonly nc1: string | null; readonly refusedNc1?: string; readonly dxf?: string; readonly refused?: undefined } | { readonly mark: string; readonly refused: string })[];
  /** Every sheet, the pieces' own too, without its drawing. */
  readonly drawings: readonly { readonly id: string; readonly kind: "piece" | FrameCoreSheet["kind"]; readonly name: string; readonly number: string; readonly title: string; readonly rev: string; readonly date: string; readonly changed: boolean; readonly bill: Bill }[];
  /** Every sheet but the pieces' own. */
  readonly sheets: readonly FrameCoreSheet[];
  /** Sheets that were given out before and are not made any more. */
  readonly removed: readonly string[];
  /** The 3D model as IFC text. */
  readonly ifc: string;
  /** For the next issue: each sheet every time it was given out, and each mark with the steel it stands for. */
  readonly log?: readonly SheetIssue[]; readonly kept: readonly KeptMark[];
}
export function runFrameCore(request: FrameCoreRequest): FrameCoreResult;
/** What is known of the steel itself, before any sheet. */
export type FrameSteel = Pick<FrameCoreResult, "errors" | "warnings" | "faces" | "parts" | "placed" | "bolts" | "welds" | "copes" | "clashes" | "marks" | "assemblies">;
export interface WeldRun { readonly at: CorePoint; readonly along: CorePoint; readonly side: CorePoint; readonly length: number; readonly leg: number }
/** The steel, marks and weld lines the files are made from, without a sheet. */
export function runFrameParts(request: Pick<FrameCoreRequest, "state" | "withheld" | "units" | "paper" | "previous">): FrameSteel & { readonly runs: readonly { readonly id: string; readonly runs: readonly WeldRun[] }[] };
/** How wide a sheet prints some words, in millimeters. */
export function sheetTextWidth(words: string, height: number, bold?: boolean): number;
