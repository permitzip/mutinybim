/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
// `checks.trailerHitch`, and the answers Showcase sheet G-477 charts. The seed runs no solver, so they are
// recorded here from the example: RECORD_TRAILER_HITCH=1 writes them again.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SETTINGS, asRevision, type ModelState } from "@permitzip/bim-kernel";
import * as moves from "@permitzip/bim-moves";
import { RECORDED_HITCHES } from "../../bim-first-party/src/seed/showcase-trailer-hitch.recorded";
import example from "../examples/check-trailer-hitch";
import { checks, runScript, searchReference, sliceModel, type TrailerHitchInput } from "../src";

jest.mock("@permitzip/bim-moves", () => {
  const real = jest.requireActual<typeof import("@permitzip/bim-moves")>("@permitzip/bim-moves");
  return { ...real, proveTrailerHitch: jest.fn(real.proveTrailerHitch) };
});
const real = jest.requireActual<typeof import("@permitzip/bim-moves")>("@permitzip/bim-moves");
const solve = jest.mocked(moves.proveTrailerHitch);
beforeEach(() => { solve.mockReset().mockImplementation(real.proveTrailerHitch); });

const input: TrailerHitchInput = { trailerAxleDistanceM: 8, initialAngleRad: [0.1, 0.1], limitRad: 0.3, segments: [{ signedLengthM: -2, curvaturePerM: 0 }] };
const rejected = (reason: string) => ({ witness: null, check: { status: "rejected", reason } });
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

it.each(["checks.trailerHitch", "hitch angle", "G-477"])("is found by %s", (query) => {
  expect(searchReference(query, 3).map((hit) => hit.name)).toContain("checks.trailerHitch");
});

it("answers for a hitch set back and for both joints of a wagon, and replays them", async () => {
  const turn: TrailerHitchInput = { trailerAxleDistanceM: 4.5, initialAngleRad: [0, 0], limitRad: 0.6, segments: [{ signedLengthM: 2.8, curvaturePerM: 0.25 }] };
  expect((await checks.trailerHitch(turn)).check).toMatchObject({ verdict: "within_declared_limit" });
  expect((await checks.trailerHitch({ ...turn, hitchSetBackM: 2.2 })).check).toMatchObject({ verdict: "outside_declared_limit" });
  const wagon: TrailerHitchInput = { ...turn, trailerAxleDistanceM: 2, hitchSetBackM: 1, secondJoint: { axleDistanceM: 3, initialAngleRad: [0.6, 0.6], limitRad: 0.6 } };
  const answer = await checks.trailerHitch(wagon);
  expect(answer.check).toMatchObject({ status: "accepted", verdict: "not_proven", hitchVerdict: "within_declared_limit", secondJoint: { verdict: "not_proven" }, reason: expect.stringContaining("second joint") });
  expect(await checks.trailerHitch(wagon, { witness: plain(answer.witness) })).toEqual(answer);
  expect(await checks.trailerHitch(turn, { witness: answer.witness })).toEqual(rejected("invalid or stale declaration"));
  expect(await checks.trailerHitch({ ...turn, hitchSetBackM: 6 })).toEqual(rejected("unsupported hitch declaration"));
});

it("takes an optional value that is undefined as left out", async () => {
  const answer = await checks.trailerHitch(input);
  expect(await checks.trailerHitch({ ...input, hitchSetBackM: undefined, secondJoint: undefined })).toEqual(answer);
  expect(answer.check.status).toBe("accepted");
});

it("solves once, then replays a stored receipt without solving", async () => {
  const answer = await checks.trailerHitch(input);
  expect(answer.check).toMatchObject({ status: "accepted", verdict: "within_declared_limit" });
  expect(solve).toHaveBeenCalledTimes(1);
  expect(await checks.trailerHitch(input, { witness: plain(answer.witness) })).toEqual(answer);
  expect(solve).toHaveBeenCalledTimes(1);
});

it("never solves in place of a receipt it can't read, and never runs its getters", async () => {
  const { witness } = await checks.trailerHitch(input) as { witness: Record<string, unknown> };
  solve.mockClear();
  const read = jest.fn(() => witness), sparse: unknown[] = [];
  sparse.length = 1;
  const shape: unknown[] = [
    null, {}, { witness: undefined }, { get witness() { return read(); } }, Object.create({ witness }),
    { witness: Object.defineProperty({ ...witness }, "request", { enumerable: true, get: read }) }, { witness: { ...witness, endpoints: sparse } },
  ];
  for (const replay of shape) expect(await checks.trailerHitch(input, replay as { witness: unknown })).toEqual(rejected("shape"));
  for (const wrong of [null, {}, { ...witness, extra: 1 }])
    expect(await checks.trailerHitch(input, { witness: wrong })).toEqual(rejected("invalid or stale declaration"));
  expect(await checks.trailerHitch({ ...input, limitRad: 0.4 }, { witness })).toEqual(rejected("invalid or stale declaration"));
  expect(await checks.trailerHitch(input, { witness: { ...witness, verdict: "not_proven" } })).toEqual(rejected("summary differs from checked endpoints"));
  expect(solve).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

it("refuses a declaration with a getter, a gap, a misspelled field or a path that is too long", async () => {
  const read = jest.fn(() => 8), segments: TrailerHitchInput["segments"][number][] = [];
  segments.length = 1;
  for (const wrong of [{ ...input, get trailerAxleDistanceM() { return read(); } }, { ...input, segments }])
    expect(await checks.trailerHitch(wrong)).toEqual(rejected("shape"));
  const leg = { signedLengthM: 15, curvaturePerM: 0 };
  for (const wrong of [{ ...input, limit: 1 }, { ...input, segments: [leg, leg, leg] }])
    expect(await checks.trailerHitch(wrong)).toEqual(rejected("unsupported hitch declaration"));
  expect(read).not.toHaveBeenCalled();
});

it("answers about the declaration and receipt as they were when it was called, and hands back its own copy", async () => {
  const answer = await checks.trailerHitch(input), before = plain(answer), mine = plain(input) as { limitRad: number } & TrailerHitchInput;
  const replay = { witness: plain(answer.witness) }, stored = replay.witness as { endpoints: [number, number][][] };
  const fresh = checks.trailerHitch(mine), replayed = checks.trailerHitch(mine, replay);
  mine.limitRad = 0.05;
  stored.endpoints[0]![0] = [1, 1];
  replay.witness = null;
  expect(await fresh).toEqual(before);
  const again = await replayed;
  expect(again).toEqual(before);
  // Changing the receipt afterwards doesn't change the angle already reported.
  const { endpoints } = again.witness as typeof stored;
  endpoints[0]!.at(-1)!.fill(1);
  expect(again.check).toEqual(before.check);
});

/** The largest angle, either way, that the enclosure allows at the start and at 24 even steps of each leg, by distance traveled. */
function upperBounds(request: TrailerHitchInput, start: readonly [number, number], endpoints: moves.TrailerHitchWitness["endpoints"]): [number, number][] {
  const size = (range: readonly [number, number]) => Math.max(Math.abs(range[0]), Math.abs(range[1]));
  const points: [number, number][] = [[0, size(start)]];
  let before = 0;
  request.segments.forEach(({ signedLengthM }, leg) => {
    const states = endpoints[leg] ?? [], length = Math.abs(signedLengthM);
    for (let i = 1; i <= 24; i++) {
      const n = Math.round((states.length * i) / 24), state = states[n - 1];
      if (state) points.push([before + (length * n) / states.length, size(state)]);
    }
    before += length;
  });
  return points;
}

it("records what G-477 charts, from the example's own declarations", async () => {
  const asked = jest.spyOn(checks, "trailerHitch");
  const model: ModelState = { modelId: "g477", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const out = await runScript(example, { slice: sliceModel(model, example.manifest.reads), values: {}, scriptHash: "sha256:g477" });
  if (out.kind !== "edits") throw new Error(JSON.stringify(out));
  expect(out.steps).toBe(0);
  // Each path is solved, then replayed: the replay is the answer that counts.
  const calls = asked.mock.calls.filter(([, replay]) => replay !== undefined);
  const answers = await Promise.all(asked.mock.results.filter((_, i) => asked.mock.calls[i]?.[1] !== undefined).map((r) => r.value as ReturnType<typeof checks.trailerHitch>));
  const reported = (out.report ?? []).filter((row) => !row.label.endsWith(", second joint"));
  const rows = answers.map(({ witness, check }, i) => {
    if (check.status !== "accepted") throw new Error(check.reason);
    const { verdict, endRad, rangeRad, hitchVerdict, secondJoint } = check, { request, endpoints, secondJoint: second } = witness as moves.TrailerHitchWitness;
    return {
      label: reported[i]?.label, input: calls[i]?.[0], verdict, endRad, rangeRad, upper: upperBounds(request, request.initialAngleRad, endpoints),
      ...(secondJoint && second && request.secondJoint ? { hitchVerdict, secondJoint: { ...secondJoint, upper: upperBounds(request, request.secondJoint.initialAngleRad, second.endpoints) } } : {}),
    };
  });
  expect(reported.map((row) => row.value)).toEqual(rows.map((row) => row.verdict));
  expect(out.report?.at(-1)).toMatchObject({ label: "Back up a wagon, second joint", value: rows.at(-1)?.secondJoint?.verdict });
  expect(rows.map((row) => row.verdict)).toEqual(["within_declared_limit", "outside_declared_limit", "not_proven", "within_declared_limit", "outside_declared_limit", "outside_declared_limit"]);
  // The same turn swings about 30 degrees over the axle and 43 with the hitch behind it.
  expect(rows[3]!.endRad[1] * (180 / Math.PI)).toBeCloseTo(30, 0);
  expect(rows[4]!.endRad[1] * (180 / Math.PI)).toBeCloseTo(43, 0);
  // The second path ends inside the limit it passed on the way, near the exact angle 2 atan(tan(0.05) e^(12/8)).
  const there = rows[1]!;
  expect(there.endRad[1]).toBeLessThan(0.3);
  expect(there.rangeRad[1]).toBeCloseTo(2 * Math.atan(Math.tan(0.05) * Math.exp(1.5)), 2);
  if (process.env.RECORD_TRAILER_HITCH === "1") {
    writeFileSync(join(__dirname, "../../bim-first-party/src/seed/showcase-trailer-hitch.recorded.ts"), `// SPDX-License-Identifier: Apache-2.0
// Recorded from the check-trailer-hitch example by packages/bim-script/__tests__/trailer-hitch-check.test.ts with RECORD_TRAILER_HITCH=1. Don't edit it by hand.
type Range = readonly [number, number];
interface RecordedHitch {
  readonly label: string;
  readonly input: {
    readonly trailerAxleDistanceM: number; readonly hitchSetBackM?: number; readonly initialAngleRad: Range; readonly limitRad: number;
    readonly secondJoint?: { readonly axleDistanceM: number; readonly initialAngleRad: Range; readonly limitRad: number };
    readonly segments: readonly { readonly signedLengthM: number; readonly curvaturePerM: number }[];
  };
  readonly verdict: "within_declared_limit" | "outside_declared_limit" | "not_proven";
  readonly hitchVerdict?: RecordedHitch["verdict"];
  readonly endRad: Range;
  readonly rangeRad: Range;
  /** Distance traveled in metres, and the largest angle the proven range allows there, either way, in radians. */
  readonly upper: readonly Range[];
  readonly secondJoint?: { readonly verdict: RecordedHitch["verdict"]; readonly endRad: Range; readonly rangeRad: Range; readonly upper: readonly Range[] };
}

export const RECORDED_HITCHES: readonly RecordedHitch[] = ${JSON.stringify(rows)};
`);
    return;
  }
  expect(RECORDED_HITCHES).toEqual(plain(rows));
});
