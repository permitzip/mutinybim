// SPDX-License-Identifier: Apache-2.0
//
// Part of permitzip/mutinybim#3519: small views of the screen, tree half.
//
// A full accessibility tree of the editor runs to hundreds of nodes and
// hundreds of kilobytes. An agent needs the controls it can act on. This
// module turns a saved CDP `Accessibility.getFullAXTree` snapshot (main's
// `AxTreeSnapshot`, checked by `parseAccessibilityTree`) into:
//
// - **A compact first look.** Only controls that can be acted on, the focused
//   one first, then those in an open dialog, up to a fixed number, ending with
//   what was left out ("444 nodes, 40 shown, 4 unlabeled controls hidden").
//   Values are dropped from every control that can hold typed text.
// - **Priority order inside the budget.** Visible controls outside lists;
//   visible regions and landmarks; visible controls inside lists, grids,
//   trees and tables; then offscreen content. Output stays in tree order with
//   each row's ancestor path. A node whose visibility is unknown is treated
//   as visible, never dropped, and a separate cap bounds how many nodes are
//   examined at all.
// - **Find, expand and map**, answered from the saved tree with no new
//   capture: search by text, role or capability (exact, prefix, substring,
//   then in-order letters; a top set plus the total, and a hint to narrow a
//   broad search), the rows under one node, or a shallow map of named
//   regions with how many controls each holds.
// - **A size report** comparing the full tree's JSON with the compact view.
//
// Pure and offline: no screen, driver or model. Stable row ids across looks
// and checked diffs are the next slice; until then a row is named by its
// snapshot `nodeId`.

import {
  ACTIONABLE_AX_ROLES,
  INTRINSIC_TOGGLE_AX_ROLES,
  type AxNode,
  type AxTreeSnapshot,
  type AxValue,
} from "@permitzip/bim-editor/editor/accessibility/ax-tree-checker";

// ---------------------------------------------------------------------------
// 1. Limits and role groups
// ---------------------------------------------------------------------------

/** Rows in a first look unless the caller asks for fewer. */
export const DEFAULT_LOOK_BUDGET = 40;
/** Hard ceiling on rows in one look, whatever the caller asks. */
export const MAX_LOOK_BUDGET = 200;
/** Nodes examined before the walk stops, so a huge tree costs a bounded amount. */
export const DEFAULT_EXAMINE_CAP = 5000;
/** Results returned by find unless the caller asks for fewer. */
export const DEFAULT_FIND_LIMIT = 10;
/** Above this many matches, find says the search is broad and should be narrowed. */
export const BROAD_SEARCH_THRESHOLD = 25;
/** Longest name kept in a row; longer names are cut with an ellipsis. */
export const MAX_ROW_NAME_LENGTH = 80;

/** Roles that accept typed text, whose values are never shown. */
export const TEXT_ENTRY_ROLES: ReadonlySet<string> = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);

/** Roles that hold repeated content; controls inside them rank below the rest. */
export const COLLECTION_ROLES: ReadonlySet<string> = new Set([
  "list",
  "listbox",
  "grid",
  "treegrid",
  "tree",
  "table",
  "rowgroup",
]);

export const DIALOG_ROLES: ReadonlySet<string> = new Set(["dialog", "alertdialog"]);

/** Regions and landmarks shown as context rows and listed by the map. */
export const REGION_ROLES: ReadonlySet<string> = new Set([
  "banner",
  "main",
  "navigation",
  "complementary",
  "contentinfo",
  "region",
  "form",
  "search",
  "toolbar",
  "tablist",
  "tabpanel",
  "dialog",
  "alertdialog",
  "menu",
  "menubar",
]);

/** State properties worth a few characters in a row. */
const STATE_PROPERTIES = ["expanded", "pressed", "checked", "selected", "disabled", "focused"] as const;

export const FIND_CAPABILITIES = ["click", "toggle", "expand", "select", "type"] as const;
export type FindCapability = (typeof FIND_CAPABILITIES)[number];

const SELECT_ROLES: ReadonlySet<string> = new Set(["option", "tab", "radio", "treeitem", "menuitemradio"]);
const CLICK_ROLES: ReadonlySet<string> = new Set(["button", "link", "menuitem"]);

// ---------------------------------------------------------------------------
// 2. Rows
// ---------------------------------------------------------------------------

export type Visibility = "visible" | "offscreen" | "unknown";

/** Priority tier, lower first. */
export type RowTier = 0 | 1 | 2 | 3 | 4 | 5;

export interface TreeRow {
  readonly nodeId: string;
  /** Position in the snapshot, for tree order. */
  readonly order: number;
  readonly role: string;
  readonly name: string;
  readonly actionable: boolean;
  readonly visibility: Visibility;
  readonly focused: boolean;
  readonly inDialog: boolean;
  readonly inCollection: boolean;
  readonly states: readonly string[];
  /** Shown only for controls that cannot hold typed text. */
  readonly value?: string;
  /** Names of the named regions and landmarks above this row, outermost first. */
  readonly path: readonly string[];
  readonly tier: RowTier;
}

export interface IndexedTree {
  readonly totalNodes: number;
  readonly examined: number;
  readonly capped: boolean;
  readonly rows: readonly TreeRow[];
  readonly byId: ReadonlyMap<string, TreeRow>;
  readonly children: ReadonlyMap<string, readonly string[]>;
}

function text(value: AxValue | undefined): string {
  const raw = value?.value;
  if (raw === undefined || raw === null) return "";
  return String(raw).replace(/\s+/g, " ").trim();
}

function roleOf(node: AxNode): string {
  return text(node.role).toLowerCase();
}

function property(node: AxNode, name: string): AxValue["value"] | undefined {
  return node.properties?.find((p) => p.name === name)?.value.value;
}

function isTrue(value: AxValue["value"] | undefined): boolean {
  return value === true || value === "true";
}

function visibilityOf(node: AxNode): Visibility {
  const hidden = property(node, "hidden");
  const offscreen = property(node, "offscreen");
  if (isTrue(hidden) || isTrue(offscreen)) return "offscreen";
  if (hidden === false || hidden === "false") return "visible";
  return "unknown";
}

function cut(value: string): string {
  return value.length > MAX_ROW_NAME_LENGTH ? `${value.slice(0, MAX_ROW_NAME_LENGTH - 1)}…` : value;
}

function tierOf(row: Omit<TreeRow, "tier">): RowTier {
  // Unknown visibility counts as visible: a node is never dropped for it.
  if (row.visibility === "offscreen") return 5;
  if (row.actionable && row.focused) return 0;
  if (row.actionable && row.inDialog) return 1;
  if (row.actionable && !row.inCollection) return 2;
  if (!row.actionable && REGION_ROLES.has(row.role)) return 3;
  return 4;
}

/**
 * Indexes a checked snapshot once: roles, names, states, ancestor paths and
 * tiers. Ignored nodes are skipped. The walk stops after `examineCap` nodes.
 */
export function indexTree(tree: AxTreeSnapshot, examineCap: number = DEFAULT_EXAMINE_CAP): IndexedTree {
  const cap = Math.max(1, Math.floor(examineCap));
  const nodes = tree.nodes;
  const nodeById = new Map<string, AxNode>();
  for (const node of nodes) nodeById.set(node.nodeId, node);

  const rows: TreeRow[] = [];
  const byId = new Map<string, TreeRow>();
  const children = new Map<string, string[]>();
  const examined = Math.min(nodes.length, cap);

  for (let order = 0; order < examined; order += 1) {
    const node = nodes[order] as AxNode;
    if (node.ignored === true) continue;
    const role = roleOf(node);
    const path: string[] = [];
    let inDialog = false;
    let inCollection = false;
    let parentId = node.parentId;
    for (let depth = 0; parentId !== undefined && depth < 64; depth += 1) {
      const parent = nodeById.get(parentId);
      if (parent === undefined) break;
      const parentRole = roleOf(parent);
      if (DIALOG_ROLES.has(parentRole) || isTrue(property(parent, "modal"))) inDialog = true;
      if (COLLECTION_ROLES.has(parentRole)) inCollection = true;
      const parentName = text(parent.name);
      if (REGION_ROLES.has(parentRole) && parentName !== "") path.unshift(cut(parentName));
      parentId = parent.parentId;
    }
    if (node.parentId !== undefined) {
      const siblings = children.get(node.parentId) ?? [];
      siblings.push(node.nodeId);
      children.set(node.parentId, siblings);
    }
    const states: string[] = [];
    for (const name of STATE_PROPERTIES) {
      const value = property(node, name);
      if (value === undefined || value === null || value === "") continue;
      if (name === "disabled" || name === "focused") {
        if (isTrue(value)) states.push(name);
      } else {
        states.push(`${name}=${String(value)}`);
      }
    }
    const actionable = ACTIONABLE_AX_ROLES.has(role);
    const rawValue = text(node.value);
    const showValue = actionable && !TEXT_ENTRY_ROLES.has(role) && rawValue !== "";
    const base = {
      nodeId: node.nodeId,
      order,
      role,
      name: cut(text(node.name)),
      actionable,
      visibility: visibilityOf(node),
      focused: isTrue(property(node, "focused")),
      inDialog: inDialog || DIALOG_ROLES.has(role),
      inCollection,
      states,
      ...(showValue ? { value: cut(rawValue) } : {}),
      path,
    };
    const row: TreeRow = { ...base, tier: tierOf(base) };
    rows.push(row);
    byId.set(row.nodeId, row);
  }
  return { totalNodes: nodes.length, examined, capped: examined < nodes.length, rows, byId, children };
}

// ---------------------------------------------------------------------------
// 3. The compact first look
// ---------------------------------------------------------------------------

export interface CompactLook {
  readonly rows: readonly TreeRow[];
  readonly totalNodes: number;
  readonly examined: number;
  readonly capped: boolean;
  /** Labeled controls and regions that did not fit the budget. */
  readonly notShown: number;
  /** Controls with no name, left out because no one can aim at them by name. */
  readonly unlabeledHidden: number;
  readonly summary: string;
}

export interface CompactLookOptions {
  readonly budget?: number;
  readonly examineCap?: number;
}

function budgetOf(requested: number | undefined): number {
  const value = requested === undefined ? DEFAULT_LOOK_BUDGET : Math.floor(requested);
  return Math.min(MAX_LOOK_BUDGET, Math.max(1, value));
}

/**
 * Chooses rows by tier, then tree order, up to the budget, and returns them in
 * tree order. Only controls and named regions are candidates; an unnamed
 * control is counted, not shown.
 */
export function compactLook(tree: AxTreeSnapshot, options: CompactLookOptions = {}): CompactLook {
  const indexed = indexTree(tree, options.examineCap);
  const budget = budgetOf(options.budget);
  let unlabeledHidden = 0;
  const candidates: TreeRow[] = [];
  for (const row of indexed.rows) {
    if (row.actionable) {
      if (row.name === "") unlabeledHidden += 1;
      else candidates.push(row);
    } else if (REGION_ROLES.has(row.role) && row.name !== "") {
      candidates.push(row);
    }
  }
  const chosen = [...candidates].sort((a, b) => a.tier - b.tier || a.order - b.order).slice(0, budget);
  chosen.sort((a, b) => a.order - b.order);
  const notShown = candidates.length - chosen.length;
  const parts = [`${indexed.totalNodes} nodes`, `${chosen.length} shown`];
  if (notShown > 0) parts.push(`${notShown} more not shown`);
  if (unlabeledHidden > 0) parts.push(`${unlabeledHidden} unlabeled control${unlabeledHidden === 1 ? "" : "s"} hidden`);
  if (indexed.capped) parts.push(`stopped after ${indexed.examined} nodes`);
  return {
    rows: chosen,
    totalNodes: indexed.totalNodes,
    examined: indexed.examined,
    capped: indexed.capped,
    notShown,
    unlabeledHidden,
    summary: parts.join(", "),
  };
}

/** One line per row: `[id] role "name" value (states) in a > b`. */
export function formatRow(row: TreeRow): string {
  const value = row.value !== undefined ? ` = "${row.value}"` : "";
  const states = row.states.length > 0 ? ` (${row.states.join(", ")})` : "";
  const offscreen = row.visibility === "offscreen" ? " [offscreen]" : "";
  const path = row.path.length > 0 ? ` in ${row.path.join(" > ")}` : "";
  return `[${row.nodeId}] ${row.role} "${row.name}"${value}${states}${offscreen}${path}`;
}

export function formatCompactLook(look: CompactLook): string {
  return [...look.rows.map(formatRow), look.summary].join("\n");
}

// ---------------------------------------------------------------------------
// 4. Find, expand and map over the saved tree
// ---------------------------------------------------------------------------

export type FindMatch = "exact" | "prefix" | "substring" | "fuzzy";

export interface FindQuery {
  readonly text?: string;
  readonly role?: string;
  readonly capability?: FindCapability;
  readonly limit?: number;
}

export interface FindHit {
  readonly row: TreeRow;
  readonly match: FindMatch;
}

export interface FindResult {
  readonly hits: readonly FindHit[];
  readonly total: number;
  /** Set when the search matched more than `BROAD_SEARCH_THRESHOLD` rows. */
  readonly narrow?: string;
}

const MATCH_RANK: Record<FindMatch, number> = { exact: 0, prefix: 1, substring: 2, fuzzy: 3 };

function matchText(name: string, query: string): FindMatch | undefined {
  const a = name.toLowerCase();
  const q = query.toLowerCase().trim();
  if (q === "") return undefined;
  if (a === q) return "exact";
  if (a.startsWith(q)) return "prefix";
  if (a.includes(q)) return "substring";
  let at = 0;
  for (const ch of a) {
    if (ch === q[at]) at += 1;
    if (at === q.length) return "fuzzy";
  }
  return undefined;
}

function hasCapability(row: TreeRow, capability: FindCapability): boolean {
  if (!row.actionable) return false;
  switch (capability) {
    case "click":
      return CLICK_ROLES.has(row.role);
    case "toggle":
      return INTRINSIC_TOGGLE_AX_ROLES.has(row.role) || row.states.some((s) => s.startsWith("pressed="));
    case "expand":
      return row.states.some((s) => s.startsWith("expanded="));
    case "select":
      return SELECT_ROLES.has(row.role);
    case "type":
      return TEXT_ENTRY_ROLES.has(row.role);
  }
}

/**
 * Searches the saved tree by text, role and capability together (all given
 * parts must match). Best text matches come first, then tree order.
 */
export function findRows(tree: AxTreeSnapshot | IndexedTree, query: FindQuery): FindResult {
  const indexed = "rows" in tree ? tree : indexTree(tree);
  const limit = Math.min(MAX_LOOK_BUDGET, Math.max(1, Math.floor(query.limit ?? DEFAULT_FIND_LIMIT)));
  const role = query.role?.toLowerCase().trim();
  const hits: FindHit[] = [];
  for (const row of indexed.rows) {
    if (role !== undefined && role !== "" && row.role !== role) continue;
    if (query.capability !== undefined && !hasCapability(row, query.capability)) continue;
    let match: FindMatch = "exact";
    if (query.text !== undefined) {
      const found = matchText(row.name, query.text);
      if (found === undefined) continue;
      match = found;
    } else if (role === undefined && query.capability === undefined) {
      continue;
    }
    hits.push({ row, match });
  }
  hits.sort((a, b) => MATCH_RANK[a.match] - MATCH_RANK[b.match] || a.row.order - b.row.order);
  const total = hits.length;
  return {
    hits: hits.slice(0, limit),
    total,
    ...(total > BROAD_SEARCH_THRESHOLD
      ? { narrow: `${total} rows match. Add a role or capability, or use more of the name.` }
      : {}),
  };
}

export type ExpandResult =
  | { readonly ok: true; readonly rows: readonly TreeRow[]; readonly total: number; readonly notShown: number }
  | { readonly ok: false; readonly reason: "unknown_node" };

/** The rows under one node, in tree order, up to `limit`. */
export function expandRow(tree: AxTreeSnapshot | IndexedTree, nodeId: string, limit: number = DEFAULT_LOOK_BUDGET): ExpandResult {
  const indexed = "rows" in tree ? tree : indexTree(tree);
  if (!indexed.byId.has(nodeId)) return { ok: false, reason: "unknown_node" };
  const max = Math.min(MAX_LOOK_BUDGET, Math.max(1, Math.floor(limit)));
  const found: TreeRow[] = [];
  const stack = [...(indexed.children.get(nodeId) ?? [])].reverse();
  const seen = new Set<string>([nodeId]);
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    const row = indexed.byId.get(id);
    if (row === undefined) continue;
    found.push(row);
    const kids = indexed.children.get(id);
    if (kids !== undefined) for (let i = kids.length - 1; i >= 0; i -= 1) stack.push(kids[i] as string);
  }
  found.sort((a, b) => a.order - b.order);
  const shown = found.filter((row) => row.actionable || row.name !== "").slice(0, max);
  return { ok: true, rows: shown, total: found.length, notShown: found.length - shown.length };
}

export interface RegionEntry {
  readonly row: TreeRow;
  /** Controls anywhere under this region. */
  readonly controls: number;
}

/** A shallow map: every named region or landmark and how many controls it holds. */
export function mapRegions(tree: AxTreeSnapshot | IndexedTree): readonly RegionEntry[] {
  const indexed = "rows" in tree ? tree : indexTree(tree);
  const entries: RegionEntry[] = [];
  for (const row of indexed.rows) {
    if (!REGION_ROLES.has(row.role) || row.name === "") continue;
    // Count every control below, not just the rows that fit a page.
    let controls = 0;
    const stack = [...(indexed.children.get(row.nodeId) ?? [])];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      if (indexed.byId.get(id)?.actionable === true) controls += 1;
      for (const kid of indexed.children.get(id) ?? []) stack.push(kid);
    }
    entries.push({ row, controls });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// 5. Size report
// ---------------------------------------------------------------------------

export interface SizeReport {
  readonly screen: string;
  readonly fullBytes: number;
  readonly compactBytes: number;
  readonly totalNodes: number;
  readonly shownRows: number;
}

/** Bytes of the full tree as JSON against the compact view's text, in UTF-8. */
export function sizeReport(tree: AxTreeSnapshot, options: CompactLookOptions = {}): SizeReport {
  const look = compactLook(tree, options);
  const encoder = new TextEncoder();
  return {
    screen: tree.screen ?? "unnamed",
    fullBytes: encoder.encode(JSON.stringify(tree)).length,
    compactBytes: encoder.encode(formatCompactLook(look)).length,
    totalNodes: look.totalNodes,
    shownRows: look.rows.length,
  };
}
