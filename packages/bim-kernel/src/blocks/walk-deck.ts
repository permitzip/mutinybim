// SPDX-License-Identifier: Apache-2.0
import { ANALYSIS_RESULT_KIND, analysisResultStatus, readAnalysisResult } from "../analysis/result-record";
import { elementDiscipline } from "../categories/disciplines-in-use";
import { livePartType } from "../parts";
import { elementsOfKind, recordsOfKinds } from "../store";
import type { BimElement, ModelState } from "../types";
import { modelBlocks, renderModelBlock } from "./placements";

export interface WalkDeckOptions {
  /** Preview the same report after changing a room's headcount on an isolated copy. */
  readonly occupancy?: { readonly spaceId: string; readonly people: number };
  /** A captured view or selection. An empty selection must stay empty. */
  readonly ids?: readonly string[];
  readonly discipline?: string;
  readonly search?: string;
  readonly section?: "decisions" | "parts" | "reports";
  readonly index?: number;
}
export interface WalkSlide {
  readonly id: string;
  readonly title: string;
  readonly section: "decisions" | "parts" | "reports";
  readonly discipline: string;
  readonly source: string;
  readonly subjectId?: string;
  readonly text: string;
  readonly incomplete: boolean;
}
export interface WalkDeck {
  readonly revision: number;
  readonly disciplines: readonly string[];
  readonly total: number;
  readonly index: number;
  readonly slide: WalkSlide | null;
}

/**
 * One slide at a time. Never run every calculation to build a contents list.
 * A report uses its home sheet's renderer. A decision has to opt in with a
 * public note. In particular, never fall back to reasoning or private notes.
 */
export function readDeckPages(model: ModelState, options: WalkDeckOptions = {}): WalkDeck {
  const { elements, revision } = model;
  const scope = options.ids && new Set(options.ids);
  const disciplines = new Set<string>();
  const term = options.search?.trim().toLowerCase();
  const index = options.index ?? 0;
  let total = 0;
  let slide: WalkSlide | null = null;
  function add(meta: Omit<WalkSlide, "text" | "incomplete">, read: () => { text: string; incomplete?: boolean }) {
    disciplines.add(meta.discipline);
    if (options.discipline && options.discipline !== meta.discipline) return;
    if (options.section && options.section !== meta.section) return;
    if (term && ![meta.title, meta.id, meta.source, meta.subjectId].some(s => s?.toLowerCase().includes(term))) return;
    if (total++ !== index) return;
    const value = read();
    slide = { ...meta, text: value.text, incomplete: Boolean(value.incomplete) };
  }
  function trade(el: BimElement | undefined) {
    return el?.partition?.discipline ?? (el && elementDiscipline(elements, el)) ?? "general";
  }
  function inScope(id: string, subjectId?: string) {
    return !scope || scope.has(id) || (subjectId !== undefined && scope.has(subjectId));
  }

  for (const { id, determination: d } of elementsOfKind(elements, "determination")) {
    const subjectId = d.subject.id;
    const note = d.publicNote?.trim();
    if (d.status !== "recorded" || !note || !inScope(id, subjectId)) continue;
    const subject = subjectId ? elements[subjectId] : undefined;
    if (subjectId && (!subject || ("deleted" in subject && subject.deleted))) continue;
    add({ id, section: "decisions", title: d.title || d.key, source: "Storybook · " + d.key,
      discipline: trade(subject), ...(subjectId && { subjectId }) }, () => ({ text: note }));
  }
  for (const el of recordsOfKinds(elements, [ANALYSIS_RESULT_KIND])) {
    const result = readAnalysisResult(el);
    if (!result || !inScope(result.id, result.subjectId)) continue;
    const { id, analysis, subjectId, engine, engineVersion, ranAt } = result;
    add({ id, subjectId, section: "reports", title: analysis, discipline: trade(elements[subjectId]),
      source: engine + " " + engineVersion + " · " + ranAt.slice(0, 10) }, () => {
      if (analysisResultStatus(model, result) !== "current") {
        return { text: "Inputs changed since this run. Run the analysis again.", incomplete: true };
      }
      const lines = result.values.map(v => [v.key, v.mode, v.quantity,
        v.value === null ? v.reason : v.value + " " + v.unit].join(" · "));
      return { text: [...lines, ...result.notes].join("\n"), incomplete: result.values.some(v => v.value === null) };
    });
  }
  for (const block of modelBlocks(model)) {
    const { blockId: id, sheetId, sheetNumber, sheetName, spec } = block;
    if (!inScope(id, spec.subjectId) && !scope?.has(sheetId)) continue;
    const sheet = elements[sheetId];
    if (sheet?.kind !== "sheet" || sheet.deleted) continue;
    add({ id, section: "reports", title: block.title || sheetName, discipline: sheet.props?.discipline ?? trade(sheet),
      source: sheetNumber + " · " + (spec.calc?.template ?? spec.table?.kind ?? sheetName),
      ...(spec.subjectId && { subjectId: spec.subjectId }) }, () => {
      const result = renderModelBlock(model, id)?.rendered;
      return { text: result?.text || "No result on this sheet.", incomplete: !result?.text || Boolean(result.unresolved.length) };
    });
  }
  // Direct ID lookups in Walk. Only an explicit project read lists all marked parts.
  const parts = scope ? Array.from(scope, id => elements[id]) : elementsOfKind(elements, "part");
  for (const part of parts) {
    if (part?.kind !== "part" || (!scope && !part.mark.trim())) continue;
    const def = livePartType(elements, part)?.definition;
    const level = elements[part.levelId];
    add({ id: part.id, subjectId: part.id, section: "parts", discipline: trade(part),
      title: part.mark || part.id, source: def?.familyName ?? part.typeId }, () => ({
      text: [def?.typeName ?? "Part type unavailable", def?.category, level?.kind === "level" ? level.name : part.levelId].filter(Boolean).join("\n"),
      incomplete: !def,
    }));
  }
  return { revision, disciplines: [...disciplines].sort(), total, index, slide };
}
