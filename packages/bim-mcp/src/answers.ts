import { AgentSessionError, type AgentEditResult } from "@permitzip/bim-sync";

/** How every MutinyBIM tool answers: JSON an agent reads, and plain lines it can repeat verbatim. */

/**
 * Payloads larger than this switch from indented (`null, 2`) to compact JSON
 * to avoid burning 35–53% of agent context on indentation whitespace.
 */
export const COMPACT_JSON_THRESHOLD_CHARS = 4_000;

export function stringifyToolJson(value: unknown, compactThreshold = COMPACT_JSON_THRESHOLD_CHARS): string {
  const compact = JSON.stringify(value);
  if (compact === undefined) return "null";
  if (compact.length > compactThreshold) return compact;
  return JSON.stringify(value, null, 2);
}

export function text(value: unknown) {
  return { content: [{ type: "text" as const, text: stringifyToolJson(withRefusalShape(value)) }] };
}

const REFUSED = new Set<unknown>(["refused", "would_refuse", "would_be_refused", "conflict"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Every refusal an agent reads carries the rule's `code` and the
 * `element_ids` involved, whichever tool built it (the kernel always names
 * them; some tools dropped them on the way out).
 */
export function withRefusalShape(value: unknown): unknown {
  if (!isRecord(value) || !REFUSED.has(value.status)) return value;
  const { elementIds, ...rest } = value;
  const ids = Array.isArray(rest.element_ids) ? rest.element_ids : Array.isArray(elementIds) ? elementIds : [];
  const code = typeof rest.code === "string" ? rest.code : value.status === "conflict" ? "conflict" : "refused";
  return { ...rest, code, element_ids: ids };
}

/** "Not sent: <why>. Nothing changed." for an edit refused before it reached the model server. */
export function notSent(why: string): string {
  return `Not sent: ${why.replace(/\.$/, "")}. Nothing changed.`;
}

export function failure(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

/**
 * How much of a large edit an answer echoes. A script that draws a site or a
 * typical floor saves hundreds of elements in one step; the answer names a
 * few and counts the rest, so it never costs an agent's context more than a
 * few KB. Edits within these caps answer exactly as before.
 */
/** Changed ids the message names before "… and N more". */
export const MESSAGE_CHANGED_IDS = 10;
/** Changed ids `changedIds` lists before it is cut (with `changedIdCount` the true total). */
export const MAX_CHANGED_IDS = 50;
/** Summary lines kept as they are; a longer summary collapses repeated lines. */
export const SUMMARY_LINES_AS_IS = 12;
/** Summary lines an answer lists after collapsing, before "… and N more". */
export const MAX_SUMMARY_LINES = 20;
/** One summary line's length before it is cut. */
export const MAX_SUMMARY_LINE_CHARS = 300;

type Saved = Extract<AgentEditResult, { status: "saved" }>;

/** A number standing on its own in a summary line ("8 walls", "Level 3"), not one inside an id ("wall-a1-12"). */
const LONE_NUMBER = /(?<![\w.\u2026-])\d+(?:\.\d+)?(?![\w\u2026-]|\.\d)/g;

/** The numbers one place in a folded line took: "8" when always the same, else "lowest–highest" as written. */
function fill(values: readonly string[]): string {
  let lo = values[0] ?? "";
  let hi = lo;
  for (const v of values) {
    if (Number(v) < Number(lo)) lo = v;
    if (Number(v) > Number(hi)) hi = v;
  }
  return Number(lo) === Number(hi) ? lo : `${lo}\u2013${hi}`;
}

/**
 * A long summary, with lines that differ only in their numbers folded into
 * one: "Drew 8 walls on Level 1, closed" ×86 reads "Drew 4–38 walls on Level
 * 1–6, closed ×86". A summary within SUMMARY_LINES_AS_IS lines comes back
 * unchanged. At most MAX_SUMMARY_LINES lines, the last saying how many more.
 */
export function compactSummary(lines: readonly string[]): readonly string[] {
  if (lines.length <= SUMMARY_LINES_AS_IS) return lines;
  const groups = new Map<string, { readonly first: string; readonly values: string[][]; count: number }>();
  for (const line of lines) {
    const values: string[] = [];
    const shape = line.replace(LONE_NUMBER, (n) => {
      values.push(n);
      return "\u0000";
    });
    const group = groups.get(shape);
    if (!group) {
      groups.set(shape, { first: line, values: values.map((v) => [v]), count: 1 });
      continue;
    }
    values.forEach((v, i) => group.values[i]?.push(v));
    group.count += 1;
  }
  const folded = [...groups.entries()].map(([shape, g]) => {
    if (g.count === 1) return g.first;
    let i = 0;
    return `${shape.replace(/\u0000/g, () => fill(g.values[i++] ?? []))} \u00d7${g.count}`;
  });
  const cut = folded.map((line) => (line.length <= MAX_SUMMARY_LINE_CHARS ? line : `${line.slice(0, MAX_SUMMARY_LINE_CHARS)}\u2026`));
  if (cut.length <= MAX_SUMMARY_LINES) return cut;
  const more = cut.length - (MAX_SUMMARY_LINES - 1);
  return [...cut.slice(0, MAX_SUMMARY_LINES - 1), `\u2026 and ${more} more different lines`];
}

/** "a, b, c" or, past MESSAGE_CHANGED_IDS, the first ten and "… and N more". */
function changedWords(ids: readonly string[]): string {
  if (ids.length === 0) return "nothing";
  if (ids.length <= MESSAGE_CHANGED_IDS) return ids.join(", ");
  return `${ids.slice(0, MESSAGE_CHANGED_IDS).join(", ")} \u2026 and ${ids.length - MESSAGE_CHANGED_IDS} more (${ids.length} in all)`;
}

function savedLine(result: Saved): string {
  const summary = result.summary ?? [];
  // A long summary is in the answer's `summary`, folded; the message points at it instead of repeating it.
  const said = summary.length === 0 ? "" : summary.length <= SUMMARY_LINES_AS_IS ? ` ${summary.join(". ")}.` : ` What it did is in summary (${summary.length} lines, folded).`;
  return `Saved as Rev ${result.revision}${result.rebased ? " (applied on top of newer changes that did not overlap)" : ""}. Changed: ${changedWords(result.changedIds)}.${said}${openIssuesLine(result.openIssues)}`;
}

/** Plain-language line an agent (and the tool card) can repeat verbatim. */
export function describeEditResult(result: AgentEditResult): string {
  switch (result.status) {
    case "saved":
      return savedLine(result);
    case "conflict":
      return `Not saved: ${result.message}${result.withRevision !== null ? ` (Rev ${result.withRevision})` : ""}. Read the model again at Rev ${result.latestRevision}; ask before overriding someone else's change.`;
    case "refused":
      return `Not saved: ${result.message}. Nothing changed.`;
    case "not_saved_yet":
      return `Not saved yet: ${result.message}`;
  }
}

/** Issues open before an edit that it left alone: said once, so a saved edit isn't read as "the model is clean". */
function openIssuesLine(issues: readonly { readonly message: string; readonly elementIds: readonly string[] }[] | undefined): string {
  if (!issues || issues.length === 0) return "";
  const [first] = issues;
  const more = issues.length > 1 ? ` and ${issues.length - 1} more` : "";
  return ` The model still has ${issues.length} open issue${issues.length === 1 ? "" : "s"} from before this edit (${first?.message}${more}); fix ${issues.length === 1 ? "it" : "them"} with edits to those elements (bim_validation_issues lists them).`;
}

/**
 * The saved edit's ids and summary as an answer carries them: as they are
 * within the caps; past them `changedIds` keeps its name and type with the
 * first MAX_CHANGED_IDS, `changedIdCount` is the true total, and `summary`
 * is folded (`summaryLineCount` the lines it had).
 */
function cappedFacts(facts: Omit<Saved, "openIssues" | "savedSnapshot">, modelId: string) {
  const { changedIds, summary, confirmedWrites, ...rest } = facts;
  const cutIds = changedIds.length > MAX_CHANGED_IDS;
  const foldSummary = summary !== undefined && summary.length > SUMMARY_LINES_AS_IS;
  const writes = confirmedWrites ? cappedWrites(confirmedWrites) : undefined;
  return {
    ...rest,
    changedIds: cutIds ? changedIds.slice(0, MAX_CHANGED_IDS) : changedIds,
    ...(cutIds ? {
      changedIdCount: changedIds.length,
      changedIdsTruncated: true,
      changed_ids_hint: `changedIds lists the first ${MAX_CHANGED_IDS} of ${changedIds.length}. Read the rest from the model at Rev ${facts.revision} (model ${modelId}): bim_query_elements by kind and level, or a read script.`,
    } : {}),
    ...(summary !== undefined ? { summary: foldSummary ? compactSummary(summary) : summary } : {}),
    ...(foldSummary ? { summaryLineCount: summary.length } : {}),
    ...(writes ? { confirmedWrites: writes } : {}),
  };
}

type Writes = NonNullable<Saved["confirmedWrites"]>;
const WRITE_LISTS = ["updatedIds", "removedIds", "addedConnectionIds", "removedConnectionIds"] as const;

/** Observed writes as an answer carries them: a list past MAX_CHANGED_IDS is cut, its true length beside it. */
export type CappedWrites = Writes & { readonly [K in (typeof WRITE_LISTS)[number] as `${K}Count`]?: number };

function cappedWrites(writes: Writes): CappedWrites {
  const out: Record<string, unknown> = { ...writes };
  for (const key of WRITE_LISTS) {
    const ids = writes[key];
    if (ids.length <= MAX_CHANGED_IDS) continue;
    out[key] = ids.slice(0, MAX_CHANGED_IDS);
    out[`${key}Count`] = ids.length;
  }
  return out as CappedWrites;
}

/** An edit's answer as tools return it. Open issues as a count: the message names the first, bim_validation_issues reads them all. */
export function editResultBody(result: AgentEditResult, modelId: string) {
  if (result.status !== "saved") {
    // A refusal or conflict names the elements involved: the first MAX_CHANGED_IDS, and how many in all.
    const many = "elementIds" in result && result.elementIds.length > MAX_CHANGED_IDS;
    const ids = many ? { elementIds: result.elementIds.slice(0, MAX_CHANGED_IDS), elementIdCount: result.elementIds.length } : {};
    return { ...result, ...ids, message: describeEditResult(result), model_id: modelId };
  }
  const { openIssues, savedSnapshot, ...facts } = result;
  const receipt = savedSnapshot ? { kind: "confirmed_model_save", model_id: savedSnapshot.modelId, committed_revision: result.revision, basis: "authority_snapshot" } : undefined;
  return { ...cappedFacts(facts, modelId), message: describeEditResult(result), model_id: modelId, ...(openIssues ? { open_issues: openIssues.length } : {}), ...(receipt ? { save_receipt: receipt } : {}) };
}

export function explain(err: unknown, tool: string) {
  console.error(`[mcp:${tool}] failed`, err);
  if (err instanceof AgentSessionError) {
    const lead = err.code === "denied" ? "The model server refused access" : "Could not reach the model server";
    return failure(`${lead}: ${err.message}`);
  }
  return failure(err instanceof Error ? err.message : `Unexpected error in ${tool}`);
}
