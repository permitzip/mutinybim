// SPDX-License-Identifier: Apache-2.0
/**
 * What a drawing prints in capitals, and what it can't. Two things keep the
 * case they were typed in:
 *
 * - Greek letters and the micro sign, which are symbols on a drawing (and the
 *   PDF's standard fonts have no capital for the micro sign).
 * - Unit symbols and abbreviations, metric and imperial: mm, kPa, ft, in., lb.
 *   The case can be part of the quantity (30 mA is not 30 MA), and one rule for
 *   all of them is one a reader can learn.
 *
 * Units spelled out (feet, inches) are words, so they print in capitals.
 * Nothing here guesses at a unit typed in the wrong case.
 */

import { VOLUME_FLOW_SPELLINGS } from "@permitzip/bim-units";

// Units whose symbol has a capital. `h`, `p`, `dc` and `ac` are watt-hours, peak, and the two currents.
const CAPITAL_UNIT = "(?:W(?:h|p|dc|ac|th|e)?|VAh|VA[Rr]h?|var|VA|V(?:AC|DC|ac|dc|rms)?|A(?:h|IC|AC|DC|ac|dc|rms)?|Hz|Pa|eV|J|N|F|H|S|C|T|K|L|B(?:A|m|i)?|Bq|Gy|Sv|\u03a9|\u2126)";
const MICRO = "[\u00b5\u03bc]";
/** Small letters that spell no word, so they are units wherever they stand. */
const METRIC = "[nmcdk]m|[mk]g|[nm]s|ml|k?l[mx]|[mk]?mol|mbar|kcal|kgf|m(?=[\u207b\u00b9\u00b2\u00b3\u2074])";
const IMPERIAL = `(?:sq|cu)\\.?[ \u00a0\u202f](?:ft|in|yd)|ft|yd|lbs?|lbf|oz|kips?|plf|klf|pli|ps[if][gad]?|ks[if]|pc[fi]|${VOLUME_FLOW_SPELLINGS}|cfs|gp[mdhf]|fp[ms]|mph|rpm|pp[mb]|sf|[Gg]al|b?hp|hr|kcmil|[kM]?Btuh?|MMBtuh?|in(?=[\u00b2\u00b3\u2074]|\\^?[2-4](?![0-9]))`;
/** A gauge pressure written as one word: `mmHg`, `inHg`, `inwg`, `mmH₂O`. */
const GAUGE = "(?:mm|cm|in)(?:Hg|H[2\\u2082]O|[Ww][GgCc])";
const SMALL = `(?:${GAUGE}|${METRIC}|${IMPERIAL})`;
/** With a prefix, or with a small letter of its own. Without a prefix `We` and `var` are words, so they aren't here. */
const SYMBOL = `(?:${MICRO}(?:${CAPITAL_UNIT}|mHg|[mgsl]|mol|bar|mho)|[mknpdchMGT]${CAPITAL_UNIT}|Wh|VAh|VArh?|Ah|Hz|Pa|eV|Bq|Gy|Sv|${SMALL})`;
/** Symbols that are also letters or words. They are units only after a number, or joined to another unit. */
const LOOSE = "(?:in|min|sec|yr|bar|mho|mils?|tons?|deg|cd|ha|ac|cf|cy|lf|fc|ga|gr|[lmsghdk])";
const END = "(?![\\p{L}\\p{M}_])";
/** `N·m`, `W/(m²·K)`, `L/s`: a capital unit alone starts a compound only before one of these. */
const LEAD = `[WNJAVCLh](?=[\u00b7\u22c5/]\\(?(?:${SMALL}|min|[msh])${END})`;
/** A number (`5`, `1,219`, `3 1/2`, `24x12`), but not the end of a name such as `S-623`. */
const NUMBER = "(?<=(?<!(?<!\\d)[\\p{L}#](?<!ft)-?)(?<![\\d.,])[\\d\u00bc-\u00be\u2150-\u215e][\\d.,\u00bc-\u00be\u2150-\u215e]*";
const SPACE = "[ \u00a0\u202f]";
/** `2 in the` and `1 in 16` are words. `10d` is a nail, and `3g` is as likely to be a mark. */
const AFTER_NUMBER = `${NUMBER}${SPACE})(?!in${SPACE}(?:\\d|(?:the|an?|all|any|each|every|its|one|this|that|these|those|both|total|use|place|model|order)${END}))${LOOSE}|${NUMBER}-?)(?:in|m|d|k)`;
/** A heading's unit, `Width (in)` or `Width, in.`, and a table cell that holds only a unit. */
const HEADING = "(?<=[\\p{L}\\d.] \\()(?:in|min|sec|m|s|h)(?=\\.?\\))|(?<=[\\p{L}\\d.], )in(?=\\.?$)|(?<=^\\s*)(?:in|min|sec|m|s|h)(?=\\.?\\s*$)";
const POWER = "(?:\u207b?[\u00b9\u00b2\u00b3\u2074]|\\^?[2-4](?![0-9]))?";
/** The rest of a compound unit: `kN·m`, `mW/(cm²·K)`, `kip-ft`, `h·ft²·°F/Btu`. */
const REST = `(?:[\u00b7\u22c5*/-]\\(?(?:${SYMBOL}|${CAPITAL_UNIT}|${LOOSE}|\u00b0[FC])${END}${POWER}\\)?${END})*`;
/** A gauge pressure's fluid written apart: `in. w.g.`, `in.Hg`, `mm Hg`. */
const FLUID = `(?:(?<=in|mm|cm)\\.?${SPACE}?(?:w\\.?[gc]\\.?|Hg|H[2\\u2082]O)${END})?`;
const UNIT = new RegExp(`(?<![\\p{L}\\p{M}_])(?:${SYMBOL}|${LEAD}|${AFTER_NUMBER}|${HEADING})${END}${POWER}${REST}${FLUID}`, "gu");
const SMALL_LETTER = /\p{Ll}/u;
const SYMBOL_LETTER = /[\u00b5\u0370-\u03ff\u1f00-\u1fff]/;
const PROTECTED_TEXT = new RegExp(`${UNIT.source}|${SYMBOL_LETTER.source}+`, "gu");

/** Where `text` holds Greek letters, micro signs and unit symbols that print as typed, as start and end offsets. */
export function unitSymbolRanges(text: string): readonly (readonly [number, number])[] {
  if (!SMALL_LETTER.test(text) && !SYMBOL_LETTER.test(text)) return [];
  return [...text.matchAll(PROTECTED_TEXT)].map((m) => [m.index, m.index + m[0].length] as const);
}

/** Each character of `text` (by code point) as a drawing prints it. One can print as two: `ß` is `SS`. */
export function drawnCharacters(text: string): string[] {
  const units = unitSymbolRanges(text);
  const out: string[] = [];
  let at = 0;
  let k = 0;
  for (const ch of text) {
    while ((units[k]?.[1] ?? Infinity) <= at) k++;
    out.push(at >= (units[k]?.[0] ?? Infinity) ? ch : ch.toUpperCase());
    at += ch.length;
  }
  return out;
}

/**
 * Text as a drawing prints it: in capitals, except the symbols above. The model
 * keeps the words as they were typed. The writers (SVG, PDF, CAD) change them
 * as they draw, and every width measurement (`textWidth`,
 * `estimateTextWidthMm`) measures what prints, so wrapping, fitting and label
 * spacing match it. Doing it twice changes nothing.
 */
export function drawingCaps(text: string): string {
  return drawnCharacters(text).join("");
}

/**
 * Drawing layout is synchronous, like the kernel's pack scope. Deep calls to
 * shared metrics see the same choice as their parent sheet. Writers that await
 * receive the choice on the finished scene instead of keeping this scope open.
 * Outside a scope, such as sizing a schedule before it is placed, text is
 * measured in capitals, because that is how a project prints unless it says not to.
 */
let capitals = true;
export function withDrawingCapitals<T>(enabled: boolean, layout: () => T): T {
  const previous = capitals;
  capitals = enabled;
  try {
    const result = layout();
    if (result && typeof result === "object" && "then" in result && typeof result.then === "function") throw new Error("Drawing layout must be synchronous");
    return result;
  } finally {
    capitals = previous;
  }
}

export const measuringCapitals = (): boolean => capitals;
export const drawingText = (text: string): string => capitals ? drawingCaps(text) : text;
export const layoutCharacters = (text: string): readonly string[] => capitals ? drawnCharacters(text) : [...text];
