/**
 * @jest-environment node
 *
 * The development summary reads the civil site calculation. Beside a damaged slab it still prints the failures the
 * sound floors prove, and judges nothing about a building that stands off the parcel. The model is synthetic.
 */
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-pack";
import { CIVIL_PACK, SITE_LAYOUT_CLASS, evaluateSiteStatistics } from "@permitzip/bim-pack-civil";
import { siteSummary } from "@permitzip/bim-pack-development";

const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const zone = (zoneId: string, purpose: string, outline: ReturnType<typeof box>) => ({ type: "create_zone", zoneId, name: zoneId, purpose, outline: { levelId: "L1", outline } });
const slab = (elementId: string, levelId: string, outline: ReturnType<typeof box>) =>
  ({ type: "create_element", elementId, levelId, kind: "slab", size: { thicknessMm: 150 }, placement: { kind: "area", outline } });

/** The summary's result for each limit, with the last corner of the upper slab lost. */
function results(...more: object[]) {
  const set = PackSet.create([CIVIL_PACK]);
  const model = withPackSet(set, () => withUpgradePolicy(() => true, () => [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 4000 },
    zone("lot", SITE_LAYOUT_CLASS.parcel, box(-1_000, -1_000, 20_000, 6_000)),
    zone("line", SITE_LAYOUT_CLASS.setback, box(-1_000, -1_000, 10_500, 6_000)),
    slab("floor", "L1", box(0, 0, 10_000, 5_000)),
    { type: "add_architecture", levelId: "L1", walls: [], openings: [], casework: [], rooms: [{ roomId: "rm", number: "1", name: "Room", outline: box(0, 0, 10_000, 5_000) }] },
    slab("upper", "L2", box(0, 0, 10_000, 5_000)),
    ...more,
  ].reduce<ModelState>((before, command) => {
    const next = executeCommand(before, command as Command);
    if (!next.ok) throw new Error(next.error.message);
    return next.model;
  }, { modelId: "damaged-slab-summary", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS })));
  const upper = model.elements["upper"];
  if (upper?.kind !== "slab") throw new Error("no upper slab");
  const outline = [...upper.outline.slice(0, 3), {}];
  const damaged = { ...model, elements: Object.assign({ ...model.elements }, { upper: { ...upper, outline, placement: { ...upper.placement, outline } } }) };
  const zoning = withPackSet(set, () => evaluateSiteStatistics(damaged, { maxFar: 0.1, maxImperviousPct: 10, minOpenSpacePct: 90, parkingRatioPer1000Sf: 5, requiredLoadingSpaces: 0 }));
  const { rows = [] } = siteSummary({ basis: { modelId: model.modelId, revision: 1 }, zoning }).blocks[0] ?? {};
  return Object.fromEntries(rows.map((row) => [row.key, row.result]));
}

it("prints the failures the sound floors prove beside a damaged slab", () => {
  expect(results()).toMatchObject({ far: "does_not_meet", impervious: "does_not_meet", openSpace: "does_not_meet", parking: "does_not_meet" });
});

it("doesn't judge a building off the parcel because another slab is damaged", () => {
  expect(results(slab("other", "L1", box(35_000, 0, 45_000, 5_000)))).toMatchObject({ far: null, setbacks: null });
});
