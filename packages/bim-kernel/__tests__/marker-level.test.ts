/** @jest-environment node */
import { buildViewScene, planReferenceViews, toDocumentRecord, type ViewElement } from "../src";
import { twoLevels, type Log } from "./a13a-fixtures";

const crop = { min: { x: 0, y: -1000 }, max: { x: 10000, y: 8000 } };
const section = { start: { x: 0, y: 1000 }, end: { x: 10000, y: 1000 }, depthMm: 3000, direction: 1 };
function fixture(): Log {
  const m = twoLevels();
  for (const n of [1, 2]) {
    const x = n * 3000;
    m.ok({ type: "create_element", kind: "wall", elementId: "w" + n, levelId: "L" + n, placement: { kind: "line", start: { x, y: 0 }, end: { x, y: 2000 } }, size: { thicknessMm: 300, heightMm: 3000 } });
    m.ok({ type: "create_view", viewId: "p" + n, viewType: "floor_plan", name: "Plan " + n, crop, props: { level: "Level " + n } });
  }
  return m;
}
const patch = (props: Record<string, unknown>) => ({ type: "set_view_properties", viewId: "cut", props });

it.each(["section", "elevation"])("scopes a %s mark without removing either wall, and can recover a filtered cut in place", (viewType) => {
  const m = fixture();
  const create = { type: "create_view", viewId: "cut", name: "Across both walls", viewType, crop };
  m.ok({ ...create, props: { section } });
  const marks = () => ["p1", "p2"].map(id => planReferenceViews(m.head, m.head.elements[id] as ViewElement).length);
  const picture = () => buildViewScene(m.head, "cut").scene.primitives;
  const full = picture();
  expect(marks()).toEqual([1, 1]);
  m.ok(patch({ level: "Level 2" }));
  const filtered = picture();
  expect(filtered).not.toEqual(full);
  expect(marks()).toEqual([0, 1]);
  const changed = m.ok(patch({ level: null, markerLevelId: "L2" }));
  expect(picture()).toEqual(full);
  expect(marks()).toEqual([0, 1]);
  expect((m.head.elements.cut as ViewElement).cropMin).toEqual(crop.min);
  m.ok({ type: "undo", revision: changed.revision });
  expect(picture()).toEqual(filtered);
  m.ok({ ...create, name: "Other", viewId: "other", props: { section, markerLevelId: "L1" } });
  expect(marks()).toEqual([1, 1]);
  m.ok(patch({ level: null, markerLevelId: null }));
  expect(marks()).toEqual([2, 1]);
});

it("rejects an invalid floor, a plan and older peers, including on restoration", () => {
  const m = fixture();
  const older = (feature: string) => feature !== "views:marker_level";
  const create = { type: "create_view", viewId: "cut", viewType: "section", name: "Section", crop, props: { section, markerLevelId: "L2" } };
  expect(m.refused(create, older)).toMatch(/older version/);
  m.ok(create);
  const stored = toDocumentRecord(m.head.elements.cut as ViewElement);
  expect(m.refused(patch({ markerLevelId: "p1" }))).toMatch(/not a marker level/i);
  expect(m.refused({ type: "duplicate_view", viewId: "cut", newViewId: "dup" }, older)).toMatch(/older version/);
  expect(m.refused({ type: "create_view_template", viewTemplateId: "tpl", name: "Template", locks: ["pack_props"], props: { markerLevelId: "L2" } })).toMatch(/section/);
  expect(m.refused(patch({ markerLevelId: "L1" }), older)).toMatch(/older version/);
  expect(m.refused({ ...patch({ markerLevelId: "L1" }), viewId: "p1" })).toMatch(/section/);
  expect(m.refused({ ...patch({ level: null }), viewId: "p1" })).toMatch(/section/);
  m.ok(patch({ scale: 24 }), older);
  m.ok(patch({ markerLevelId: null }));
  expect(m.refused({ type: "restore_document_elements", items: [{ elementId: "cut", before: stored, expectedVersion: m.head.elements.cut!.version }] }, older)).toMatch(/older version/);
});
