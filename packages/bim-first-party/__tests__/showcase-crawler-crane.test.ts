// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
// The crawler crane: every joint, what holds it together, the yard it stands in, and what it adds to a printed sheet.
import { MeshCache } from "@permitzip/bim-geometry";
import { applyMat4, asElementId, asRevision, buildSheetSceneFor, DEFAULT_SETTINGS, driveControls, driveOf, elementsOfKind, executeCommand, partPoser, partTypeDefinitionSchema, sceneToSvg, setPartMeshProvider, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { openDrive } from "@permitzip/bim-moves";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { CRANE_FRAME, CRANE_YARD, showcaseCrawlerCraneSheet } from "../src/seed/showcase-crawler-crane";
import { CRANE_BOOM, crawlerCrane, craneLoadMm, craneRadiusMm, craneTipMm } from "../src/seed/showcase-crawler-crane-part";

const crane = crawlerCrane();
const pose = (values: Readonly<Record<string, number>>) => {
  const bodies = partPoser(crane)?.(values);
  if (!bodies) throw new Error(`the crane can't stand at ${JSON.stringify(values)}`);
  return (body: string, at: readonly [number, number, number]) => {
    const found = bodies.find((b) => b.id === body);
    if (!found) throw new Error(`no ${body}`);
    return applyMat4(found.transform, [...at]);
  };
};
/** The head's sheave with the boom drawn level: 18,300 along it and 520 under its middle, from a pin at 1,150 and 1,650. */
const SHEAVE = [0, 19_450, 1130] as const, UNDER = [0, 19_450, 1130 - 5930] as const;
const spread = (from: number, to: number, count: number) => Array.from({ length: count }, (_, i) => from + ((to - from) * i) / (count - 1));

it("is a sound part that people drive, with a key pair for each of its five controls", () => {
  expect(partTypeDefinitionSchema.safeParse(crane).error).toBeUndefined();
  const drive = driveOf(crane);
  expect(drive && driveControls(drive).map((c) => [c.name, c.param, c.keys.join("")])).toEqual([["Hook", "hook_up", "RF"], ["Boom", "boom_angle", "TG"], ["Slew", "slew", "UJ"], ["Load", "load_turned", "IK"], ["Tracks", "spread", "OL"]]);
  expect(drive).toMatchObject({ turnsInPlace: true, rolled: "rolled", steered: "steer", seatBody: "house", grips: { left: { body: "lever_left" }, right: { body: "lever_right" } } });
});

it("stands in every pose its keys can reach, with its boom lines pinned to its pendants", () => {
  let poses = 0;
  for (const boom_angle of spread(CRANE_BOOM.min, CRANE_BOOM.max, 15)) for (const hook_up of spread(0, 13_500, 4)) for (const [slew, load_turned, out] of [[0, 0, 0], [-180, 90, 350], [77, -90, 0]] as const) {
    // `partPoser` answers null when a joint is past its limit or a pin is open by more than 0.01 mm.
    const at = pose({ boom_angle, hook_up, slew, load_turned, spread: out });
    const [x, y, z] = at("block", SHEAVE), [tx, ty, tz] = at("falls", SHEAVE), [, , under] = at("load", UNDER);
    // The hook hangs straight under the head, at the radius and height worked by hand.
    expect(Math.hypot(x - tx, y - ty)).toBeLessThan(1e-6);
    expect(tz).toBeCloseTo(craneTipMm(boom_angle), 6);
    expect(Math.hypot(tx, ty)).toBeCloseTo(craneRadiusMm(boom_angle), 6);
    expect(tz - z).toBeGreaterThanOrEqual(0);
    expect(under).toBeCloseTo(craneLoadMm(boom_angle, hook_up), 6);
    poses++;
  }
  expect(poses).toBe(180);
});

it("moves every body it has", () => {
  const rest = partPoser(crane)?.({}) ?? [];
  const moved = new Set<string>();
  for (const values of [{ hook_up: 0 }, { boom_angle: 40 }, { slew: 30 }, { load_turned: 30 }, { spread: 200 }, { rolled: 100 }, { steer: 1 }] as Readonly<Record<string, number>>[])
    for (const [i, { id, transform }] of (partPoser(crane)?.(values) ?? []).entries()) if (transform.some((v, k) => Math.abs(v - (rest[i]?.transform[k] ?? 0)) > 1e-6)) moved.add(id);
  expect(rest.map(({ id }) => id).filter((id) => !moved.has(id))).toEqual(["ground"]);
});

it("keeps its rope and its boom lines whole at both ends of their travel", () => {
  // Six slides share the travel, so each covers the gap the one above leaves.
  for (const boom_angle of [CRANE_BOOM.max, 60, CRANE_BOOM.min]) for (const hook_up of [0, 13_500]) {
    const at = pose({ boom_angle, hook_up });
    const ends = ["falls", ...[2, 3, 4, 5, 6, 7].map((n) => `falls_${n}`)].map((id) => [at(id, SHEAVE)[2], at(id, [0, 19_450, 1130 - 2600])[2]] as const);
    ends.slice(1).forEach(([top], i) => { expect(top).toBeGreaterThan(ends[i]?.[1] ?? NaN); });
    // The gantry's axle is 3,500 behind the pin and 3,300 above it, and each line is 2,800 long.
    const lines = ["stay_lines", "stay_lines_2", "bridle"].map((id) => [at(id, [0, -2350, 4950]), at(id, [0, 450, 4950])] as const);
    const from = (p: readonly number[]) => Math.hypot((p[1] ?? 0) + 2350, (p[2] ?? 0) - 4950);
    lines.slice(1).forEach(([start], i) => { expect(from(start)).toBeLessThan(from(lines[i]?.[1] ?? [])); });
  }
});

it("rolls on shoes that lie still on the floor, and starts each one where the last was", () => {
  const pitch = (2 * Math.PI * 450) / 10;
  // The crane has gone 100 ahead, so a shoe that has gone 100 back is where it was.
  const [, back] = pose({ rolled: 100 })("shoes_low_left", [-1650, 0, 0]);
  expect(back).toBeCloseTo(-100, 9);
  // One pitch on, the last flat shoe is where the first shoe round the drum began, and that one is a tenth of the way round.
  const at = pose({ rolled: pitch }), axle = 7 * pitch;
  const [, y, z] = at("shoes_back_left", [-1650, -axle, 480 - 450]);
  expect([y, z]).toEqual([expect.closeTo(-axle - 450 * Math.sin(Math.PI / 5), 6), expect.closeTo(480 - 450 * Math.cos(Math.PI / 5), 6)]);
});

describe("in its yard", () => {
  let model: ModelState;
  const after = (from: ModelState, command: Command): ModelState => {
    const result = withUpgradePolicy(() => true, () => executeCommand(from, command));
    if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
    return result.model;
  };
  beforeAll(async () => {
    setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
    const empty: ModelState = { modelId: "crane", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    model = [{ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 } as Command, ...showcaseCrawlerCraneSheet()].reduce(after, empty);
  }, 60_000);
  afterAll(() => setPartMeshProvider(null));
  const near = () => Object.keys(model.elements);
  const drive = () => {
    const found = openDrive(model, "showcase-crane-crane");
    if (!found) throw new Error("the crane should drive");
    return found;
  };
  const start = { xMm: 0, yMm: 0, headingDeg: 0 }, REST = { hook_up: 6500, boom_angle: 60, slew: 0, load_turned: 0 };

  it("is read piece by piece: a wall in the way is named with the piece that meets it", () => {
    // Were one solid unreadable, Moves would say nothing about any of them.
    const met = drive().step(start, { ...start, xMm: 8000 }, REST, 0, near());
    expect(met).toMatchObject({ obstacleId: expect.stringMatching(/^showcase-crane-barrier-/), piece: expect.stringMatching(/^(Left|Right) track$/) });
  });

  it("sets the beam on the hook between the two near columns, with 50 mm at each end", () => {
    const [west, east] = CRANE_FRAME.x, [front] = CRANE_FRAME.y;
    const middle = (west + east) / 2, slew = -Math.atan2(middle, front) * 180 / Math.PI;
    // The boom angle that puts the hook over the middle of the bay, by halving.
    let [low, high] = [CRANE_BOOM.min, CRANE_BOOM.max] as [number, number];
    for (let i = 0; i < 60; i++) { const mid = (low + high) / 2; if (craneRadiusMm(mid) > Math.hypot(middle, front)) low = mid; else high = mid; }
    const over = { boom_angle: low, slew, load_turned: -slew, hook_up: 9000 };
    const seated = { ...over, hook_up: 13_500 - (craneTipMm(low) - 5930 - CRANE_FRAME.seatMm) };
    expect(drive().work(start, over, seated, 0, near())).toBeNull();
    // A hair lower it is in the seats, and 60 mm to one side it is in a column.
    expect(drive().work(start, seated, { ...seated, hook_up: seated.hook_up - 5 }, 0, near())).toMatchObject({ piece: "Beam on the hook", obstacleId: expect.stringMatching(/^showcase-crane-column-[12]$/) });
    expect(drive().step({ ...start }, { ...start, yMm: -60 }, seated, 0, near())).toMatchObject({ piece: "Beam on the hook", obstacleId: "showcase-crane-column-2" });
    expect(drive().step({ ...start }, { ...start, yMm: -45 }, seated, 0, near())).toBeNull();
  });

  it("keeps the whole slab, and the boom out past it, in the box of the view people drive in", () => {
    const view = model.elements[asElementId("view-crawler-crane-walk")];
    const box = view?.kind === "view" ? view.props?.cropBox3d : undefined;
    if (!box) throw new Error("the walk view");
    const reach = craneRadiusMm(CRANE_BOOM.min) + 3000;
    for (const [axis, half] of [["x", box.halfSize.x], ["y", box.halfSize.y]] as const) for (const edge of CRANE_YARD[axis])
      expect(Math.abs(CRANE_YARD.origin[axis] + edge - box.center[axis]) + reach).toBeLessThan(half + 0.5);
    expect(box.center.z + box.halfSize.z).toBeGreaterThan(craneTipMm(CRANE_BOOM.max) + 1000);
  });

  it("prints the whole sheet in under 2 MB", () => {
    expect(sceneToSvg(buildSheetSceneFor(model, "sheet-crawler-crane", { projectName: "Showcase" })).length).toBeLessThan(2_000_000);
  });

  it("is hidden everywhere but on its own views", () => {
    const ids = elementsOfKind(model.elements, "part").map((p) => p.id);
    expect(ids).toHaveLength(13);
    const group = model.elements[asElementId("group-crawler-crane")];
    expect(group).toMatchObject({ entry: { defaultVisibility: "hide" } });
  });
});
