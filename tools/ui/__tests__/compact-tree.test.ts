import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@jest/globals";
import {
  parseAccessibilityTree,
  type AxNode,
  type AxTreeSnapshot,
} from "@permitzip/bim-editor/editor/accessibility/ax-tree-checker";
import {
  compactLook,
  expandRow,
  findRows,
  formatCompactLook,
  mapRegions,
  sizeReport,
} from "../compact-tree";

const FIXTURES = path.resolve(__dirname, "../../../packages/bim-editor/__tests__/fixtures");

function loadTree(file: string): AxTreeSnapshot {
  const parsed = parseAccessibilityTree(JSON.parse(readFileSync(path.join(FIXTURES, file), "utf8")), file);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.tree;
}

const savedTrees = readdirSync(FIXTURES)
  .filter((f) => f.endsWith(".axtree.json"))
  .sort();

function n(nodeId: string, role: string, name: string, parentId?: string, extra: Partial<AxNode> = {}): AxNode {
  return {
    nodeId,
    role: { type: "role", value: role },
    name: { type: "computedString", value: name },
    ...(parentId !== undefined ? { parentId } : {}),
    ...extra,
  };
}

/** A 2000-row list of buttons above an open dialog with two buttons. */
function listAboveDialog(): AxTreeSnapshot {
  const nodes: AxNode[] = [n("root", "RootWebArea", "Editor"), n("list", "list", "Elements", "root")];
  for (let i = 0; i < 2000; i += 1) {
    nodes.push(n(`item-${i}`, "listitem", "", "list"));
    nodes.push(n(`btn-${i}`, "button", `Wall ${i}`, `item-${i}`));
  }
  nodes.push(n("dlg", "dialog", "Delete 3 walls?", "root"));
  nodes.push(n("cancel", "button", "Cancel", "dlg"));
  nodes.push(n("confirm", "button", "Delete", "dlg"));
  return { nodes };
}

describe("compact first look (#3519)", () => {
  it("keeps a dialog's buttons when a 2000-row list sits above it", () => {
    const look = compactLook(listAboveDialog(), { budget: 10 });
    const ids = look.rows.map((r) => r.nodeId);
    expect(ids).toContain("cancel");
    expect(ids).toContain("confirm");
    expect(look.rows).toHaveLength(10);
    expect(look.summary).toContain("4005 nodes, 10 shown, 1993 more not shown");
  });

  it("puts the focused control first in priority, and outputs rows in tree order", () => {
    const tree = listAboveDialog();
    const nodes = tree.nodes.map((node) =>
      node.nodeId === "btn-1500" ? { ...node, properties: [{ name: "focused", value: { value: true } }] } : node,
    );
    const look = compactLook({ nodes }, { budget: 3 });
    expect(look.rows.map((r) => r.nodeId)).toEqual(["btn-1500", "cancel", "confirm"]);
    const orders = compactLook(loadTree("showcase-inspector-panel.axtree.json")).rows.map((r) => r.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
  });

  it("ranks controls outside lists above controls inside them", () => {
    const nodes: AxNode[] = [n("root", "RootWebArea", "Editor"), n("list", "list", "Views", "root")];
    for (let i = 0; i < 5; i += 1) nodes.push(n(`v-${i}`, "button", `View ${i}`, "list"));
    nodes.push(n("undo", "button", "Undo", "root"));
    expect(compactLook({ nodes }, { budget: 1 }).rows.map((r) => r.nodeId)).toEqual(["undo"]);
  });

  it("never drops a node for unknown visibility, and puts offscreen content last", () => {
    const hidden = { properties: [{ name: "hidden", value: { value: true } }] };
    const nodes: AxNode[] = [
      n("root", "RootWebArea", "Editor"),
      n("off", "button", "Offscreen", "root", hidden),
      n("unknown", "button", "No visibility read", "root"),
    ];
    expect(compactLook({ nodes }, { budget: 1 }).rows.map((r) => r.nodeId)).toEqual(["unknown"]);
    const both = compactLook({ nodes }, { budget: 5 });
    expect(both.rows.map((r) => r.nodeId)).toEqual(["off", "unknown"]);
    expect(formatCompactLook(both)).toContain('[off] button "Offscreen" [offscreen]');
  });

  it("drops values from every control that can hold typed text", () => {
    const look = compactLook(loadTree("showcase-inspector-panel.axtree.json"), { budget: 200 });
    const text = formatCompactLook(look);
    expect(text).not.toContain("NEC 440.14");
    expect(look.rows.filter((r) => ["textbox", "combobox", "searchbox", "spinbutton"].includes(r.role)).every((r) => r.value === undefined)).toBe(true);
  });

  it("counts unnamed controls instead of showing them, and says what was left out", () => {
    const nodes: AxNode[] = [n("root", "RootWebArea", "Editor"), n("a", "button", "", "root"), n("b", "button", "Save", "root")];
    const look = compactLook({ nodes });
    expect(look.rows.map((r) => r.nodeId)).toEqual(["b"]);
    expect(look.summary).toBe("3 nodes, 1 shown, 1 unlabeled control hidden");
  });

  it("bounds how many nodes are examined and says so", () => {
    const look = compactLook(listAboveDialog(), { examineCap: 100 });
    expect(look.examined).toBe(100);
    expect(look.capped).toBe(true);
    expect(look.summary).toContain("stopped after 100 nodes");
  });

  it("shows each row's path of named regions", () => {
    const look = compactLook(loadTree("showcase-render-export-dialog.axtree.json"), { budget: 200 });
    const render = look.rows.find((r) => r.name === "Render & Download Still");
    expect(render?.path).toContain("Render & Export");
    expect(render?.inDialog).toBe(true);
  });
});

describe("find, expand and map over saved Showcase trees (#3519)", () => {
  const inspector = loadTree("showcase-inspector-panel.axtree.json");

  it("finds Undo on the large inspector tree, exact match first", () => {
    const result = findRows(inspector, { text: "undo" });
    expect(result.hits[0]).toMatchObject({ match: "exact", row: { role: "button", name: "Undo" } });
  });

  it("orders exact, prefix, substring and in-order letter matches", () => {
    const nodes: AxNode[] = [
      n("root", "RootWebArea", "Editor"),
      n("sub", "button", "Quick save", "root"),
      n("fuzzy", "button", "Select all views", "root"),
      n("prefix", "button", "Save as", "root"),
      n("exact", "button", "Save", "root"),
    ];
    const result = findRows({ nodes }, { text: "save" });
    expect(result.hits.map((h) => [h.row.nodeId, h.match])).toEqual([
      ["exact", "exact"],
      ["prefix", "prefix"],
      ["sub", "substring"],
      ["fuzzy", "fuzzy"],
    ]);
  });

  it("returns a top set with the total, and asks a broad search to narrow", () => {
    const result = findRows(inspector, { role: "button", limit: 5 });
    expect(result.hits).toHaveLength(5);
    expect(result.total).toBeGreaterThan(100);
    expect(result.narrow).toMatch(/rows match/);
  });

  it("finds by capability", () => {
    const toggles = findRows(loadTree("showcase-main-toolbar.axtree.json"), { capability: "toggle" });
    expect(toggles.total).toBeGreaterThan(0);
    expect(toggles.hits.every((h) => h.row.states.some((s) => s.startsWith("pressed=")) || h.row.role === "checkbox")).toBe(true);
    const typing = findRows(inspector, { capability: "type" });
    expect(typing.hits.every((h) => ["textbox", "searchbox", "combobox", "spinbutton"].includes(h.row.role))).toBe(true);
  });

  it("expands the rows under one node in tree order, and refuses an unknown node", () => {
    const dialog = loadTree("showcase-render-export-dialog.axtree.json");
    const region = mapRegions(dialog).find((e) => e.row.name === "Render & Export");
    expect(region).toBeDefined();
    const expanded = expandRow(dialog, region?.row.nodeId as string);
    if (!expanded.ok) throw new Error("expected rows");
    expect(expanded.rows.map((r) => r.name)).toContain("Render & Download Still");
    expect(expandRow(dialog, "no-such-node")).toEqual({ ok: false, reason: "unknown_node" });
  });

  it("maps named regions with how many controls each holds", () => {
    const map = mapRegions(inspector);
    expect(map.length).toBeGreaterThan(0);
    expect(map.some((e) => e.controls > 0)).toBe(true);
  });
});

describe("size report on the saved trees (#3519)", () => {
  it.each(savedTrees)("%s: the compact view is smaller than the full tree", (file) => {
    const report = sizeReport(loadTree(file));
    expect(report.compactBytes).toBeLessThan(report.fullBytes);
    expect(report.shownRows).toBeGreaterThan(0);
  });

  it("cuts the big inspector tree to under a tenth of its bytes", () => {
    const report = sizeReport(loadTree("showcase-inspector-panel.axtree.json"));
    expect(report.compactBytes * 10).toBeLessThan(report.fullBytes);
  });
});
