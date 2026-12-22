/**
 * @jest-environment node
 *
 * A strip footing is one component placed by a point, and a join can carry its concrete far past its stored size. A
 * section must cut it wherever its outline runs. Fails when a section skips an element by its insertion point: the cuts
 * at 25 ft and 38 ft come back empty.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { buildViewScene } from "@permitzip/bim-kernel";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { FOOTING_OUTLINE_KEY, outlineText } from "../src/footing-outline";

installFirstPartyAddOns();

const FT = 304.8;

/** Primitives a cut across the strip at `xFt` gains from the footing. */
function cutAt(xFt: number): number {
  const m = twoLevels("long-footing");
  const y = 1.5 * FT;
  m.ok({
    type: "create_element", elementId: "strip", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad",
    placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 5 * FT, depthMm: 3 * FT },
    values: { [FOOTING_OUTLINE_KEY]: outlineText([{ x: 0, y: -y }, { x: 40 * FT, y: -y }, { x: 40 * FT, y }, { x: 0, y }]) },
  });
  const x = xFt * FT;
  m.ok({ type: "create_view", viewId: "v", name: "Cut", viewType: "section", crop: { min: { x: 0, y: -4 * FT }, max: { x: 8 * FT, y: 8 * FT } }, props: { scale: 48, section: { start: { x, y: -4 * FT }, end: { x, y: 4 * FT }, direction: 1, depthMm: FT } } });
  const count = (elements: typeof m.head.elements) => buildViewScene({ ...m.head, elements }, "v").scene.primitives.length;
  const { strip: _strip, ...rest } = m.head.elements;
  return count(m.head.elements) - count(rest);
}

it("a section cuts a long footing at any point along its outline", () => {
  const near = cutAt(5);
  expect(near).toBeGreaterThan(0);
  expect(cutAt(25)).toBe(near);
  expect(cutAt(38)).toBe(near);
  expect(cutAt(45)).toBe(0);
});
