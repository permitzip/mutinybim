// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Pipe routes through the caller's own points (#582): fixed elbows, an adjustable one from an add-on, turns no elbow
 * makes, and what each refusal says. Points are kept as given.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, DEFAULT_SETTINGS, executeCommand, FITTING_FAMILY_POINT, fittingFamily, planCommit, validateModel, withUpgradePolicy, type Changeset, type Command, type FittingFamily, type ModelState, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { serverProtocol } from "@permitzip/bim-sync";
import { defineScript, routes, runScript, sliceModel, units } from "../src";

installFirstPartyAddOns();

const current = <T>(work: () => T): T => withUpgradePolicy(() => true, work);
const start = (): ModelState => current(() => {
  const r = executeCommand({ modelId: "m582", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 } as Command);
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
});
/** Points 2 m apart along these plan headings, degrees from east. */
function along(headings: readonly number[]) {
  const pts = [{ x: 0, y: 0 }];
  for (const h of headings) {
    const last = pts[pts.length - 1] ?? { x: 0, y: 0 };
    pts.push({ x: Math.round((last.x + 2000 * Math.cos((h * Math.PI) / 180)) * 1000) / 1000, y: Math.round((last.y + 2000 * Math.sin((h * Math.PI) / 180)) * 1000) / 1000 });
  }
  return pts;
}
const command = (headings: readonly number[], material = "copper", kind = "domestic_cold_water", planHeadings?: "any") => ({
  type: "route_run", idPrefix: "r", levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 101.6, material },
  system: { id: "s", kind, name: "Study", ...(planHeadings ? { planHeadings } : {}) }, elevationMm: 2000, points: along(headings),
}) as unknown as Command;
const route = (m: ModelState, c: Command) => current(() => executeCommand(m, c));
function saved(headings: readonly number[], ...rest: readonly [string?, string?, "any"?]): ModelState {
  const r = route(start(), command(headings, ...rest));
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
}
function refusal(headings: readonly number[], ...rest: readonly [string?, string?]): string {
  const m = start();
  const before = JSON.stringify(m);
  const r = route(m, command(headings, ...rest));
  if (r.ok) throw new Error("routed");
  expect(JSON.stringify(m)).toBe(before);
  return r.error.message;
}
const elbows = (m: ModelState) => Object.values(m.elements).filter((e): e is RunFitting => e.kind === "run_fitting").sort((a, b) => a.id.localeCompare(b.id));
const keepsPoints = (m: ModelState, headings: readonly number[]) => {
  const segments = Object.values(m.elements).filter((e): e is RunSegment => e.kind === "run_segment");
  expect(segments).toHaveLength(headings.length);
  for (const [i, s] of segments.sort((a, b) => a.id.localeCompare(b.id)).entries()) {
    expect((Math.atan2(s.end.y - s.start.y, s.end.x - s.start.x) * 180) / Math.PI).toBeCloseTo(headings[i] ?? NaN, 2);
  }
};

describe("fixed-angle elbows through the caller's points", () => {
  it.each([["copper", "domestic_cold_water", [0, 22.5], [22.5]], ["copper", "domestic_cold_water", [90, 135, 180], [45, 45]], ["cast_iron", "sanitary", [0, 45, 105], [45, 60]], ["pvc", "storm", [0, 22.5, 82.5], [22.5, 60]]] as const)("%s %s along %j", (material, kind, headings, angles) => {
    const m = saved(headings, material, kind);
    expect(elbows(m).map((e) => e.angleDeg)).toEqual(angles);
    keepsPoints(m, headings);
    expect(current(() => validateModel(m))).toEqual([]);
  });

  it("names the point and turn no elbow makes, and what to move", () => {
    expect(refusal([0, 60])).toMatch(/The turn at point 2 is 60°, which no elbow here makes \(they turn 22½°, 45° or 90°\): move point 3, or add a point/);
    expect(refusal([0, 45, 75])).toMatch(/The turn at point 3 is 30°, which no elbow here makes/);
  });

  it("says when only the route's direction is off the grid, and both ways to keep the points work", () => {
    expect(refusal([10, 100, 145])).toMatch(/Every turn on this route is one the elbows make.*working angle.*planHeadings "any"/);
    const free = saved([10, 100, 145], "copper", "domestic_cold_water", "any");
    keepsPoints(free, [10, 100, 145]);
    const turned = current(() => executeCommand(start(), { type: "set_working_angle", angleDeg: 10 } as Command));
    if (!turned.ok) throw new Error(turned.error.message);
    const r = route(turned.model, command([10, 100, 145]));
    expect(r.ok).toBe(true);
  });

  it("refuses a leg too short for its two elbows and changes nothing", () => {
    const m = start();
    const short = { ...command([0, 90, 0]), points: [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 60 }, { x: 4000, y: 60 }] } as unknown as Command;
    const r = route(m, short);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/leg 2|point|short/i);
  });
});

describe("an add-on's adjustable elbow", () => {
  const base = fittingFamily("pipe.water.elbow_90");
  if (!base) throw new Error("no elbow");
  const adjustable: FittingFamily = { ...base, id: "zz.adjustable_elbow", name: "Adjustable elbow", angles: "any", maxTurnDeg: 75 };
  const ADDON = definePack({ id: "zzadj", name: "Adjustable elbow test add-on", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [contribute(FITTING_FAMILY_POINT, [{ family: adjustable, defaults: [] }])]);
  const withIt = <T>(work: () => T): T => withPackSet(PackSet.create([ADDON]), work);

  it.each([[[0, 30]], [[10, 47]], [[0, 75, 35]]])("turns along %j, keeping the points", (headings) => {
    withIt(() => {
      const m = saved(headings);
      expect(elbows(m).map((e) => e.family)).toEqual(headings.slice(1).map(() => adjustable.id));
      expect(elbows(m).map((e) => e.angleDeg)).toEqual(headings.slice(1).map((h, i) => expect.closeTo(Math.abs(h - (headings[i] ?? 0)), 1)));
      keepsPoints(m, headings);
      expect(current(() => validateModel(m))).toEqual([]);
    });
  });

  it("stops at its own limit", () => {
    withIt(() => expect(refusal([0, 80])).toMatch(/The turn at point 2 is 80°; .*adjustable elbow up to 75°/));
  });
});

describe("through the script route API", () => {
  async function run(m: ModelState, headings: readonly number[]) {
    const script = defineScript({ kind: "route", reads: { all: true }, parameters: {}, run(ctx) {
      routes.along(ctx, { id: "t", level: "L1", domain: "pipe", size: routes.pipe(units.mm(101.6), "copper"), system: { id: "s", kind: "domestic_cold_water", name: "Study" }, height: units.mm(2000), points: along(headings).map((p) => ({ x: units.mm(p.x), y: units.mm(p.y) })) });
      ctx.report("done", true);
    } });
    const out = await runScript(script, { slice: sliceModel(m, script.manifest.reads, [], serverProtocol().features), values: {}, scriptHash: "t582" });
    return out.kind === "edits" ? out.batches.flatMap((b) => b.commands) : [];
  }

  it("saves what it previewed and undoes in one step", async () => {
    const m = start();
    const [cmd] = await run(m, [0, 45, 90]);
    if (!cmd) throw new Error("no command");
    const log: Changeset[] = [];
    const commit = (at: ModelState, c: Command) => {
      const d = current(() => planCommit(at, [], { idempotencyKey: `k${log.length}`, baseRevision: at.revision, actor: { id: "agent:test", name: "Test", kind: "agent" }, command: c }, () => "2027-01-01T00:00:00.000Z", log));
      if (!d.ok) throw new Error(d.error.message);
      log.push(d.changeset);
      return d.model;
    };
    const after = commit(m, cmd);
    keepsPoints(after, [0, 45, 90]);
    expect(elbows(commit(after, { type: "undo", revision: after.revision } as Command))).toEqual([]);
  });

  it("refuses an unmade turn with the same words", async () => {
    await expect(run(start(), [0, 60])).rejects.toThrow(/The turn at point 2 is 60°/);
  });
});
