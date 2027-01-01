// SPDX-License-Identifier: Apache-2.0
// What `sheet-template.js` takes and gives. Paper millimeters.
/** One table of a bill. `align` says which column is the description, which grows and turns onto more lines. */
export interface BillSection {
  readonly title: string; readonly head: readonly string[]; readonly align: readonly ("left" | "right" | "grow")[]; readonly rows: readonly (readonly string[])[];
  readonly total?: readonly string[]; readonly notes?: readonly string[];
}
export interface Bill { readonly sections: readonly BillSection[] }
/** What a person states for the title block. Nobody has checked or approved a sheet, so no field says so. */
export interface TitleBlockText { readonly project?: string | undefined; readonly job?: string | undefined; readonly drawnBy?: string | undefined }
export interface TemplateRequest {
  readonly width: number; readonly height: number; readonly bill: Bill;
  readonly title: TitleBlockText & { readonly title: string; readonly kind: string; readonly number: string; readonly revision: string; readonly date: string; readonly scale: string; readonly paper: string; readonly model: string; readonly modelRevision: string };
  readonly status: { readonly label: string; readonly note: string; readonly gaps: readonly string[] };
  readonly revisions: readonly { readonly rev: string; readonly date: string; readonly note: string }[];
}
/** The width kept for the bill and the title block on paper this wide, and where that column begins. */
export function columnWidth(width: number): number;
export function columnStart(width: number): number;
export function templatePages(request: TemplateRequest, tools: { readonly textWidth: (words: string, height: number, bold?: boolean) => number; readonly wrapText: (words: string, height: number, room: number, bold: boolean, width: (words: string, height: number, bold?: boolean) => number) => readonly string[] }): readonly (readonly object[])[];
