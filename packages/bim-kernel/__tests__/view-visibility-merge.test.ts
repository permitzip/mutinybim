// SPDX-License-Identifier: Apache-2.0
import { asElementId, resolveThreeWayMerge, threeWayMerge, type ViewElement } from "../src/index";

const id = asElementId("view");
const at = (props?: ViewElement["props"]) => () => ({ kind: "view", id, props } as ViewElement);
const visible = { visible: true, halftone: false };
const screened = { visible: true, halftone: true };
const hidden = { visible: false, halftone: true };

test("both sides can hide and reveal individual elements and change different reference models", () => {
  const base = at({ hiddenElementIds: ["keep", "old", "show"], references: { local: visible, drop: visible } });
  const main = at({ hiddenElementIds: ["keep", "show", "fixture", "common"], references: { local: screened, drop: visible } });
  const branch = at({ hiddenElementIds: ["keep", "old", "roof", "common"], references: { local: visible, "new.link": hidden } });
  const result = threeWayMerge(base, main, branch, [id], [id]);
  expect(result.conflicts).toEqual([]);
  expect(result.writes[0]?.record).toMatchObject({ props: {
    hiddenElementIds: ["keep", "fixture", "common", "roof"],
    references: { local: screened, "new.link": hidden },
  } });
  expect((result.writes[0]?.record as ViewElement).props?.references).not.toHaveProperty("drop");
  expect(resolveThreeWayMerge(base, main, branch, [id], [id], []).writes).toEqual(result.writes);
});

test("first edits and clearing the last hidden id preserve independent hides", () => {
  const a = at({ hiddenElementIds: ["a"] }), b = at({ hiddenElementIds: ["b"] });
  expect(threeWayMerge(at(), a, b, [id], [id]).writes[0]?.record).toMatchObject({ props: { hiddenElementIds: ["a", "b"] } });
  expect(threeWayMerge(a, at({}), at({ hiddenElementIds: ["a", "b"] }), [id], [id]).writes[0]?.record)
    .toMatchObject({ props: { hiddenElementIds: ["b"] } });
  const cleared = threeWayMerge(at({ hiddenElementIds: ["a", "b"] }), a, b, [id], [id]);
  expect(cleared.writes[0]?.record).toEqual(at({})());
});

test("disagreement over one reference remains explicit and resolving it retains independent hides", () => {
  const base = at({ references: { link: visible } });
  const main = at({ hiddenElementIds: ["a"], references: { link: screened } });
  const branch = at({ hiddenElementIds: ["b"], references: { link: hidden } });
  expect(threeWayMerge(base, main, branch, [id], [id]).conflicts[0]?.fields?.map(f => f.path)).toEqual(["props.references"]);
  const resolved = resolveThreeWayMerge(base, main, branch, [id], [id], [{ elementId: id, field: "props.references", choose: "theirs" }]);
  expect(resolved.writes[0]?.record).toMatchObject({ props: { hiddenElementIds: ["a", "b"], references: { link: hidden } } });
  expect(threeWayMerge(base, at({}), branch, [id], [id]).conflicts).toHaveLength(1);
});

test("the merged list cannot exceed the view command limit", () => {
  const main = at({ hiddenElementIds: Array.from({ length: 5000 }, (_, i) => String(i)) });
  const branch = at({ hiddenElementIds: ["one-more"] });
  const result = threeWayMerge(at({}), main, branch, [id], [id]);
  expect(result.writes).toEqual([]);
  expect(result.conflicts[0]?.fields?.map(f => f.path)).toEqual(["props.hiddenElementIds"]);
});
