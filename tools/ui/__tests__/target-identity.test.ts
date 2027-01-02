import { describe, expect, it } from "@jest/globals";
import { knownEvidence, unknownEvidence, type Evidence } from "../fail-closed-evidence";
import {
  buildRefTable,
  checkPixelsUnderTargets,
  parseIdentityLook,
  resolveRef,
  type IdentityLook,
  type IdentityNode,
  type RefTable,
  type ScreenFrame,
} from "../target-identity";

interface NodeSpec {
  id: string;
  parent?: string | null;
  role: string;
  name?: string;
  developerId?: string;
  description?: string;
  actionable?: boolean;
  unreadName?: boolean;
  unreadParent?: boolean;
  value?: string;
}

function node(spec: NodeSpec): IdentityNode {
  const name: Evidence<string> = spec.unreadName
    ? unknownEvidence("read timed out")
    : knownEvidence(spec.name ?? "");
  return {
    id: spec.id,
    parentId: spec.unreadParent ? unknownEvidence("parent not read") : knownEvidence(spec.parent ?? null),
    role: knownEvidence(spec.role),
    name,
    actionable: knownEvidence(spec.actionable ?? spec.role === "button"),
    approvalMarker: knownEvidence(false),
    ...(spec.developerId !== undefined ? { developerId: knownEvidence(spec.developerId) } : {}),
    ...(spec.description !== undefined ? { description: knownEvidence(spec.description) } : {}),
    // Values and bounds ride along on real reads and must never affect identity.
    ...(spec.value !== undefined ? { value: spec.value, bounds: { x: 0, y: 0, width: 10, height: 10 } } : {}),
  } as IdentityNode;
}

function look(nodes: IdentityNode[], lookId = "look-1"): IdentityLook {
  return { lookId, complete: true, stopReason: "complete", nodes };
}

function table(l: IdentityLook): RefTable {
  const built = buildRefTable(l);
  if (built.decision !== "allow") throw new Error(`expected a ref table, got ${built.code}`);
  return built.table;
}

function refOf(t: RefTable, nodeId: string): number {
  for (const [index, id] of t.nodeIds) if (id === nodeId) return index;
  throw new Error(`no ref for ${nodeId}`);
}

const toolbar = [
  node({ id: "root", role: "main", name: "Editor" }),
  node({ id: "save", parent: "root", role: "button", name: "Save" }),
  node({ id: "undo", parent: "root", role: "button", name: "Undo" }),
];

describe("refs at look time (#3505)", () => {
  it("gives a ref to each actionable control that exactly one element matches, in tree order", () => {
    const t = table(look(toolbar));
    expect([...t.nodeIds.values()]).toEqual(["save", "undo"]);
    expect(t.refs.get(1)).toEqual({ role: "button", name: "Save" });
  });

  it("gives no refs at all from a partial look", () => {
    const partial: IdentityLook = { lookId: "p", complete: false, stopReason: "node_limit", nodes: toolbar };
    expect(buildRefTable(partial)).toMatchObject({ decision: "refuse", code: "look_incomplete", delivery: "not_delivered" });
  });

  it("gives two identical buttons no ref", () => {
    const t = table(
      look([
        node({ id: "root", role: "main" }),
        node({ id: "ok-1", parent: "root", role: "button", name: "OK" }),
        node({ id: "ok-2", parent: "root", role: "button", name: "OK" }),
      ]),
    );
    expect(t.refs.size).toBe(0);
    expect(t.withoutRef).toEqual([
      { nodeId: "ok-1", code: "no_ref" },
      { nodeId: "ok-2", code: "no_ref" },
    ]);
  });

  it("gives no ref when an unreadable twin might match", () => {
    const t = table(
      look([
        node({ id: "root", role: "main" }),
        node({ id: "ok-1", parent: "root", role: "button", name: "OK" }),
        node({ id: "ok-2", parent: "root", role: "button", unreadName: true }),
      ]),
    );
    expect([...t.nodeIds.values()]).not.toContain("ok-1");
  });

  it("resolves a repeated button through its row", () => {
    const rows = look([
      node({ id: "grid", role: "grid", name: "Sheets" }),
      node({ id: "row-a", parent: "grid", role: "row", name: "A-101" }),
      node({ id: "del-a", parent: "row-a", role: "button", name: "Delete" }),
      node({ id: "row-b", parent: "grid", role: "row", name: "A-102" }),
      node({ id: "del-b", parent: "row-b", role: "button", name: "Delete" }),
    ]);
    const t = table(rows);
    const ref = refOf(t, "del-b");
    expect(t.refs.get(ref)).toEqual({ role: "button", name: "Delete", within: { role: "row", name: "A-102" } });
    expect(resolveRef(t, ref, rows)).toEqual({ decision: "allow", nodeId: "del-b" });
  });

  it("uses the developer id and description as stable fields", () => {
    const t = table(
      look([
        node({ id: "root", role: "main" }),
        node({ id: "a", parent: "root", role: "button", name: "Export", developerId: "export-ifc" }),
        node({ id: "b", parent: "root", role: "button", name: "Export", developerId: "export-pdf" }),
      ]),
    );
    expect(t.refs.get(refOf(t, "b"))).toEqual({ role: "button", name: "Export", developerId: "export-pdf" });
  });

  it("checks outside looks once, including the two extra stable fields", () => {
    const good = look(toolbar);
    expect(parseIdentityLook(JSON.parse(JSON.stringify(good)))).toMatchObject({ ok: true });
    const bad = { ...good, nodes: [{ ...toolbar[0], developerId: { state: "known", value: 7 } }] };
    expect(parseIdentityLook(bad)).toMatchObject({ ok: false });
    expect(parseIdentityLook({ lookId: "x" })).toMatchObject({ ok: false });
  });
});

describe("refs at action time (#3505)", () => {
  it("resolves the same control on an unchanged tree", () => {
    const l = look(toolbar);
    const t = table(l);
    expect(resolveRef(t, refOf(t, "save"), l)).toEqual({ decision: "allow", nodeId: "save" });
  });

  it("refuses a renamed button as stale, with nothing sent", () => {
    const t = table(look(toolbar));
    const renamed = look([toolbar[0] as IdentityNode, node({ id: "save", parent: "root", role: "button", name: "Save as" }), toolbar[2] as IdentityNode]);
    expect(resolveRef(t, refOf(t, "save"), renamed)).toMatchObject({
      decision: "refuse",
      code: "stale",
      delivery: "not_delivered",
    });
  });

  it("refuses when a second matching control appears", () => {
    const t = table(look(toolbar));
    const doubled = look([...toolbar, node({ id: "save-2", parent: "root", role: "button", name: "Save" })]);
    expect(resolveRef(t, refOf(t, "save"), doubled)).toMatchObject({ decision: "refuse", code: "ambiguous" });
  });

  it("never counts an unread field as a match, and refuses a possible twin as unproven", () => {
    const t = table(look(toolbar));
    const unreadOnly = look([toolbar[0] as IdentityNode, node({ id: "save", parent: "root", role: "button", unreadName: true })]);
    expect(resolveRef(t, refOf(t, "save"), unreadOnly)).toMatchObject({ decision: "refuse", code: "identity_unproven" });
    const withTwin = look([...toolbar, node({ id: "x", parent: "root", role: "button", unreadName: true })]);
    expect(resolveRef(t, refOf(t, "save"), withTwin)).toMatchObject({ code: "identity_unproven" });
  });

  it("refuses a scoped button whose row link cannot be read", () => {
    const rows = [
      node({ id: "grid", role: "grid", name: "Sheets" }),
      node({ id: "row-a", parent: "grid", role: "row", name: "A-101" }),
      node({ id: "del-a", parent: "row-a", role: "button", name: "Delete" }),
      node({ id: "row-b", parent: "grid", role: "row", name: "A-102" }),
      node({ id: "del-b", parent: "row-b", role: "button", name: "Delete" }),
    ];
    const t = table(look(rows));
    const live = look([...rows.slice(0, 4), node({ id: "del-b", role: "button", name: "Delete", unreadParent: true })]);
    expect(resolveRef(t, refOf(t, "del-b"), live)).toMatchObject({ decision: "refuse", code: "identity_unproven" });
  });

  it("keeps identity when only a value or bounds change", () => {
    const before = look([node({ id: "root", role: "main" }), node({ id: "q", parent: "root", role: "textbox", name: "Search", actionable: true, value: "wall" })]);
    const t = table(before);
    const after = look([node({ id: "root", role: "main" }), node({ id: "q2", parent: "root", role: "textbox", name: "Search", actionable: true, value: "door" })]);
    expect(resolveRef(t, refOf(t, "q"), after)).toEqual({ decision: "allow", nodeId: "q2" });
  });

  it("refuses an unknown ref and a partial live read", () => {
    const l = look(toolbar);
    const t = table(l);
    expect(resolveRef(t, 99, l)).toMatchObject({ code: "no_ref" });
    expect(resolveRef(t, 1, { ...l, complete: false, stopReason: "timeout" })).toMatchObject({ code: "look_incomplete" });
  });

  it("builds refs over a 2000-row list of repeated buttons", () => {
    const nodes: IdentityNode[] = [node({ id: "list", role: "list", name: "Elements" })];
    for (let i = 0; i < 2000; i += 1) {
      nodes.push(node({ id: `row-${i}`, parent: "list", role: "listitem", name: `Wall ${i}` }));
      nodes.push(node({ id: `del-${i}`, parent: `row-${i}`, role: "button", name: "Remove" }));
    }
    const l = look(nodes);
    const t = table(l);
    expect(t.refs.size).toBe(2000);
    expect(resolveRef(t, refOf(t, "del-1999"), l)).toEqual({ decision: "allow", nodeId: "del-1999" });
  });
});

function frame(width: number, height: number, fill = 0): ScreenFrame {
  return { width, height, rgba: new Uint8Array(width * height * 4).fill(fill) };
}

function setPixel(f: ScreenFrame, x: number, y: number, value: number): ScreenFrame {
  const rgba = new Uint8Array(f.rgba);
  rgba[(y * f.width + x) * 4] = value;
  return { ...f, rgba };
}

describe("pixels under the target (#3505)", () => {
  it("allows a batch when every square is unchanged, even if the screen changed elsewhere", () => {
    const seen = frame(200, 200);
    const fresh = setPixel(seen, 190, 190, 255);
    expect(checkPixelsUnderTargets(seen, fresh, [{ x: 20, y: 20 }])).toEqual({ decision: "allow" });
  });

  it("refuses the whole batch on one changed pixel inside a square, naming where", () => {
    const seen = frame(200, 200);
    const fresh = setPixel(seen, 52, 40, 9);
    expect(checkPixelsUnderTargets(seen, fresh, [{ x: 150, y: 150 }, { x: 20, y: 20 }])).toMatchObject({
      decision: "refuse",
      code: "screen_changed_under_target",
      delivery: "not_delivered",
      point: { x: 20, y: 20 },
      at: { x: 52, y: 40 },
    });
  });

  it("checks only the square's size: one pixel past its edge passes", () => {
    const seen = frame(200, 200);
    expect(checkPixelsUnderTargets(seen, setPixel(seen, 53, 20, 9), [{ x: 20, y: 20 }])).toEqual({ decision: "allow" });
  });

  it("clips the square at the frame edge and refuses a point outside it", () => {
    const seen = frame(50, 50);
    expect(checkPixelsUnderTargets(seen, setPixel(seen, 0, 0, 1), [{ x: 2, y: 2 }])).toMatchObject({
      code: "screen_changed_under_target",
      at: { x: 0, y: 0 },
    });
    expect(checkPixelsUnderTargets(seen, seen, [{ x: 50, y: 10 }])).toMatchObject({ code: "target_outside_frame" });
  });

  it("refuses a frame of another size, bad bytes, an even square and an empty batch", () => {
    const seen = frame(40, 40);
    expect(checkPixelsUnderTargets(seen, frame(41, 40), [{ x: 1, y: 1 }])).toMatchObject({ code: "screen_changed_under_target" });
    expect(checkPixelsUnderTargets(seen, { width: 40, height: 40, rgba: new Uint8Array(3) }, [{ x: 1, y: 1 }])).toMatchObject({ code: "bad_frame" });
    expect(checkPixelsUnderTargets(seen, seen, [{ x: 1, y: 1 }], 64)).toMatchObject({ code: "bad_frame" });
    expect(checkPixelsUnderTargets(seen, seen, [])).toMatchObject({ code: "bad_frame" });
    expect(checkPixelsUnderTargets(seen, seen, [{ x: 1.5, y: 1 }])).toMatchObject({ code: "bad_frame" });
  });
});
