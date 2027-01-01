// SPDX-License-Identifier: Apache-2.0
// What `core.js` takes and gives. Millimeters and kilograms.
export interface CoreSection {
  readonly depth: number; readonly flangeWidth: number; readonly webThickness: number; readonly flangeThickness: number; readonly rootRadius: number; readonly massKgPerM: number;
}
export type CorePoint = readonly [number, number, number];
export interface CoreMember {
  readonly id: string; readonly type: "beam" | "column"; readonly name: string; readonly profile: string; readonly material: string;
  readonly start: CorePoint; readonly end: CorePoint; readonly rotation: number; readonly position: "top" | "middle"; readonly phase: 1;
  readonly holes: readonly never[]; readonly cuts: readonly never[];
}
export interface CoreConnection {
  readonly id: string; readonly type: "sheartab"; readonly beam: string; readonly end: "start" | "end"; readonly column: string;
  readonly params: Readonly<Record<string, number | string>>;
}
export interface CoreState {
  readonly members: readonly CoreMember[]; readonly connections: readonly CoreConnection[];
  readonly footings: readonly never[]; readonly stairs: readonly never[]; readonly bolts: readonly never[]; readonly profiles: readonly never[]; readonly plant: readonly never[]; readonly levels: readonly { readonly name: string; readonly z: number }[];
  readonly grids: { readonly x: readonly never[]; readonly y: readonly never[] }; readonly phases: readonly { readonly n: 1; readonly name: string }[]; readonly numbering: { readonly perPhase: false }; readonly issues: readonly never[]; readonly seq: 1;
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
export const SHEAR_PLATE_SETTINGS: readonly string[];
export function coreSection(name: string): CoreSection | null;
export function runCore(request: { readonly state: CoreState; readonly beamId: string; readonly units: "mm" | "ftin"; readonly paper: string; readonly label: string; readonly note: string; readonly origin: string; readonly date: string | null }): CoreResult;

export interface FrameCoreRequest {
  readonly state: CoreState;
  /** Members that are built and then left out of every mark, sheet, machine file and list. */
  readonly withheld: readonly string[];
  /** Each member's name in the model. */
  /** Whether a plan can be read. Where it cannot, its members are drawn on two. */
  readonly legible: (pdf: Uint8Array) => boolean;
  readonly names: readonly (readonly [id: string, name: string])[];
  readonly units: "mm" | "ftin"; readonly paper: string; readonly label: string; readonly note: string; readonly origin: string;
  /** Lines saying what is left out, for every sheet and for the lists. */
  readonly gaps: readonly string[]; readonly listGaps: readonly string[];
  readonly date: string | null;
}
export interface FrameCoreBolt { readonly connection: string; readonly diameter: number; readonly length: number; readonly grip: number; readonly grade: string; readonly head: CorePoint; readonly axis: CorePoint }
export interface FrameCoreWeld { readonly connection: string; readonly kind: string; readonly size: number; readonly length: number; readonly between: readonly string[]; readonly both: boolean }
export interface FrameCoreAssembly { readonly mark: string; readonly main: string; readonly members: readonly string[]; readonly count: number; readonly weightKg: number; readonly ids: readonly string[] }
export interface FrameCoreResult extends Pick<CoreResult, "errors" | "warnings" | "faces" | "parts" | "marks" | "lists" | "missingText"> {
  /** Where each piece starts and its middle is, and its own axes: along it, across it and up through its depth. */
  readonly placed: readonly { readonly id: string; readonly start: CorePoint; readonly middle: CorePoint; readonly x: CorePoint; readonly u: CorePoint; readonly v: CorePoint }[];
  readonly bolts: readonly FrameCoreBolt[];
  readonly welds: readonly FrameCoreWeld[];
  /** Pieces that run into each other. */
  readonly clashes: readonly { readonly a: string; readonly b: string; readonly depthMm: number }[];
  readonly assemblies: readonly FrameCoreAssembly[];
  readonly pieces: readonly CoreSheet[];
  readonly assemblySheets: readonly { readonly mark: string; readonly pdf: Uint8Array }[];
  readonly plans: readonly { readonly name: string; readonly pdf: Uint8Array }[];
}
export function runFrameCore(request: FrameCoreRequest): FrameCoreResult;
/** How wide a sheet prints some words, in millimeters. */
export function sheetTextWidth(words: string, height: number, bold?: boolean): number;
