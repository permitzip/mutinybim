// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * `connect_into` when no elbow makes the direct turn from the end onto the run (#577): it goes round the turn with
 * elbows the pipe has, or says why it can't.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, DEFAULT_SETTINGS, executeCommand, isConnectIntoRefusal, planCommit, planConnectInto, validateModel, withUpgradePolicy, type Changeset, type Command, type ModelState, type PartTypeDefinition, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { defineScript, routes, runScript, sliceModel } from "../src";

installFirstPartyAddOns();

type V = { readonly x: number; readonly y: number; readonly z: number };
const current = <T>(work: () => T): T => withUpgradePolicy(() => true, work);
const does = (m: ModelState, c: Command) => current(() => executeCommand(m, c));
function apply(m: ModelState, commands: readonly Command[]): ModelState {
  return commands.reduce((at, c) => {
    const r = does(at, c);
    if (!r.ok) throw new Error(`${c.type}: ${r.error.message}`);
    return r.model;
  }, m);
}

/** A unit with one outlet 300 mm ahead of its middle, 3 m up. */
const unit = (systemKind: string, z = 3000): PartTypeDefinition => ({
  familyName: "Unit", typeName: systemKind, category: "mechanical_equipment", typeParams: [], typeValues: {}, instanceParams: [], tagFields: ["mark"],
  connectors: [{ id: "o", label: "Outlet", domain: "pipe", systemKind, position: [300, 0, z], direction: [1, 0, 0], shape: "round", diameter: 50 }],
  geometry: [{ kind: "box", center: [0, 0, z], size: [600, 400, 300] }], symbol: [{ kind: "rect", center: [0, 0], size: [600, 400] }], source: { kind: "script", key: "test.unit" },
});
const KINDS = { chw: ["chilled_water_supply", "copper"], fire: ["fire_protection_wet", "steel"], drain: ["sanitary", "pvc"] } as const;

interface Setup {
  readonly kind?: keyof typeof KINDS;
  /** The way the outlet faces. */
  readonly facing: number;
  /** The main's height; the outlet is at 3000. */
  readonly height?: number;
  /** How far the main passes from the unit's middle. */
  readonly away?: number;
  /** The whole layout turned about the unit. */
  readonly turned?: number;
  readonly riser?: boolean;
  readonly onSystem?: keyof typeof KINDS;
}

function layout({ kind = "chw", facing, height = 3000, away = 4000, turned = 0, riser = false, onSystem = kind }: Setup): ModelState {
  const turn = (x: number, y: number) => {
    const t = (turned * Math.PI) / 180;
    return { x: x * Math.cos(t) - y * Math.sin(t), y: x * Math.sin(t) + y * Math.cos(t) };
  };
  const [systemKind, material] = KINDS[onSystem];
  const size = { shape: "pipe" as const, nominalMm: 50, material };
  return apply({ modelId: "m577", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    ...(turned % 45 === 0 ? [] : [{ type: "set_working_angle", angleDeg: turned }]),
    { type: "place_part", partId: "u", typeId: "unit", partType: unit(KINDS[kind][0]), levelId: "L1", position: { x: 0, y: 0 }, rotationDeg: facing + turned, mark: "U-1" },
    riser
      ? { type: "route_run", idPrefix: "main", levelId: "L1", domain: "pipe", size, system: { id: "sys", kind: systemKind, name: "Main" }, points: [{ ...turn(away, 0), elevationMm: 500 }, { ...turn(away, 0), elevationMm: 6000 }], elevationMm: 500 }
      : { type: "route_run", idPrefix: "main", levelId: "L1", domain: "pipe", size, system: { id: "sys", kind: systemKind, name: "Main" }, points: [turn(away, -6000), turn(away, 6000)], elevationMm: height },
  ] as Command[]);
}
const CONNECT = { type: "connect_into", from: [{ elementId: "u", port: "o" }], into: "main-s1", idPrefix: "c" } as const satisfies Command;

const added = (before: ModelState, after: ModelState) => Object.values(after.elements).filter((e) => !before.elements[e.id]);
const elbows = (before: ModelState, after: ModelState) => added(before, after).filter((e): e is RunFitting => e.kind === "run_fitting" && e.fittingType === "elbow");

/** The turn each new elbow makes, measured from the pipes joined to it rather than read off the fitting. */
function builtTurns(before: ModelState, after: ModelState): number[] {
  const way = (seg: RunSegment, from: "start" | "end"): V => {
    const [a, b] = from === "start" ? [seg.start, seg.end] : [seg.end, seg.start];
    const l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    return { x: (b.x - a.x) / l, y: (b.y - a.y) / l, z: (b.z - a.z) / l };
  };
  return elbows(before, after).map((f) => {
    const out = f.ports.map((p) => {
      const seg = p.link ? after.elements[p.link.elementId] : undefined;
      if (seg?.kind !== "run_segment") throw new Error(`${f.id} has an open port ${p.id}`);
      return way(seg, p.link?.port === "start" ? "start" : "end");
    });
    const [a, b] = out;
    if (!a || !b) throw new Error("an elbow has two ports");
    return Math.round(180 - (Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z))) * 180) / Math.PI);
  });
}

const wrong = (m: ModelState) => current(() => validateModel(m)).map((i) => i.message);

/** Connected: the outlet and the main both hold the new pipe, every elbow turns what it is made for, and nothing is left wrong. */
function expectJoined(before: ModelState, after: ModelState) {
  const u = after.elements.u;
  expect(u?.kind === "part" && u.links?.o?.elementId).toBe("c-1-s1");
  const turns = builtTurns(before, after);
  expect(turns.every((t) => t === 45 || t === 90 || t === 22 || t === 23)).toBe(true);
  const takeoff = added(before, after).find((e): e is RunFitting => e.kind === "run_fitting" && (e.fittingType === "tee" || e.fittingType === "wye" || e.host !== undefined && e.host !== null));
  expect(takeoff).toBeDefined();
  expect(takeoff?.ports.every((p) => p.link) || takeoff?.host).toBeTruthy();
  expect(wrong(after)).toEqual([]);
  return turns;
}

describe("a turn no elbow makes", () => {
  it.each([10, 30, 37, 60, 75, -30])("steps over a level main from an outlet facing %s° off square, with 90° elbows", (facing) => {
    const m = layout({ facing });
    const r = does(m, CONNECT);
    if (!r.ok) throw new Error(r.error.message);
    expect(expectJoined(m, r.model)).toEqual([90, 90, 90]);
    const [answer] = current(() => planConnectInto(m, CONNECT)).sources;
    expect(answer && !isConnectIntoRefusal(answer) && answer.round).toMatch(/up and over, into its top$/);
  });

  it("turns in plan where two elbows add up to it, and prefers that to stepping over", () => {
    for (const facing of [135, -135]) {
      const m = layout({ facing });
      const r = does(m, CONNECT);
      if (!r.ok) throw new Error(r.error.message);
      expect(expectJoined(m, r.model).sort((a, b) => a - b)).toEqual([45, 90]);
      const zs = added(m, r.model).flatMap((e) => (e.kind === "run_segment" ? [e.start.z, e.end.z] : []));
      expect(Math.max(...zs) - Math.min(...zs)).toBeLessThan(1);
    }
  });

  it("keeps to the elbows each pipe has: 22½° is made in copper water pipe, not in this steel", () => {
    const copper = layout({ facing: 22.5 });
    const steel = layout({ facing: 22.5, kind: "fire" });
    const a = does(copper, CONNECT);
    const b = does(steel, CONNECT);
    if (!a.ok || !b.ok) throw new Error("both connect");
    expect(elbows(copper, a.model).map((f) => f.family)).toEqual(["pipe.water.elbow_22"]);
    expect(expectJoined(steel, b.model)).toEqual([90, 90, 90]);
  });

  it.each([0, 90, 45, 20])("does the same with the whole layout turned %s°", (turned) => {
    const square = layout({ facing: 30 });
    const m = layout({ facing: 30, turned });
    const r = does(m, CONNECT);
    const s = does(square, CONNECT);
    if (!r.ok || !s.ok) throw new Error(r.ok ? "the square one failed" : r.error.message);
    expect(expectJoined(m, r.model)).toEqual([90, 90, 90]);
    const length = (before: ModelState, after: ModelState) => added(before, after).reduce((l, e) => l + (e.kind === "run_segment" ? Math.hypot(e.end.x - e.start.x, e.end.y - e.start.y, e.end.z - e.start.z) : 0), 0);
    expect(length(m, r.model)).toBeCloseTo(length(square, s.model), 0);
  });

  it("joins an upright run with one elbow where it points at it, or by changing height first", () => {
    const m = layout({ facing: 30, riser: true });
    const r = does(m, CONNECT);
    if (!r.ok) throw new Error(r.error.message);
    expect(expectJoined(m, r.model)).toEqual([45]);
    const away = layout({ facing: 110, riser: true });
    const s = does(away, CONNECT);
    if (!s.ok) throw new Error(s.error.message);
    expect(expectJoined(away, s.model)).toEqual([90, 90, 90]);
  });

  it("goes round for a run's open end too", () => {
    const m = apply(layout({ facing: 30 }), [{ type: "route_run", idPrefix: "stub", levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 50, material: "copper" }, system: { id: "sys", kind: "chilled_water_supply" }, from: { kind: "part", partId: "u", connectorId: "o" }, points: [{ x: 1000, y: 1000 * Math.tan(Math.PI / 6) }] } as Command]);
    const r = does(m, { ...CONNECT, from: [{ elementId: "stub-s1", port: "end" }] });
    if (!r.ok) throw new Error(r.error.message);
    expect(builtTurns(m, r.model)).toEqual([90, 90, 90]);
  });
});

describe("what stays as it was", () => {
  it.each([[0, []], [45, [45]], [90, [90]]] as const)("a turn of %s° keeps its direct way", (facing, turns) => {
    const m = layout({ facing });
    const r = does(m, CONNECT);
    if (!r.ok) throw new Error(r.error.message);
    expect(expectJoined(m, r.model)).toEqual(turns);
    const [answer] = current(() => planConnectInto(m, CONNECT)).sources;
    expect(answer && "round" in answer).toBe(false);
  });

  it("a main at another height is still reached by the one drop", () => {
    const m = layout({ facing: 30, height: 2600 });
    const r = does(m, CONNECT);
    if (!r.ok) throw new Error(r.error.message);
    expect(expectJoined(m, r.model)).toEqual([90, 90]);
  });

  it("a drain never climbs over: it falls and turns in its drop, or is refused", () => {
    const low = layout({ kind: "drain", facing: 30, height: 2600 });
    const r = does(low, CONNECT);
    if (!r.ok) throw new Error(r.error.message);
    for (const e of added(low, r.model)) if (e.kind === "run_segment") expect(Math.max(e.start.z, e.end.z)).toBeLessThanOrEqual(3000.5);
    expect(does(layout({ kind: "drain", facing: 30 }), CONNECT)).toMatchObject({ ok: false });
  });

  it("points you give are followed as given: a turn no elbow makes is refused, not changed", () => {
    const r = does(layout({ facing: 30 }), { ...CONNECT, points: [{ x: 300 * Math.cos(Math.PI / 6) + 500 * Math.cos(Math.PI / 6), y: 400 }] });
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error.message).toMatch(/turn at point 2 is 30°.*elbows turn/);
  });
});

describe("refusals change nothing", () => {
  const refusal = (m: ModelState) => {
    const before = JSON.stringify(m);
    const r = does(m, CONNECT);
    expect(JSON.stringify(m)).toBe(before);
    if (r.ok) throw new Error("it was meant to be refused");
    return r.error.message;
  };

  it("names both the turn and why no way round it fits, when the main is too close", () => {
    const said = refusal(layout({ facing: 30, away: 560 }));
    expect(said).toMatch(/U-1's outlet can't join/);
  });

  it("another system's pipe is refused before any route is tried", () => {
    expect(refusal(layout({ facing: 30, onSystem: "fire" }))).toMatch(/different system/);
  });

  it("joins what it can, and names the end that can't", () => {
    const m = layout({ facing: 30 });
    const plan = current(() => planConnectInto(m, { ...CONNECT, from: [{ elementId: "u", port: "o" }, { elementId: "u", port: "nope" }] }));
    expect(plan.sources.map((s) => isConnectIntoRefusal(s))).toEqual([false, true]);
  });
});

it("plans without changing the model, builds exactly the plan, and undoes in one step", () => {
  const m = layout({ facing: 30 });
  const before = JSON.stringify(m);
  const plan = current(() => planConnectInto(m, CONNECT));
  expect(JSON.stringify(m)).toBe(before);
  const r = does(m, CONNECT);
  if (!r.ok) throw new Error(r.error.message);
  expect(JSON.stringify(apply(m, plan.commands).elements)).toBe(JSON.stringify(r.model.elements));
  // Saved and opened again, it still checks out.
  expect(wrong(JSON.parse(JSON.stringify(r.model)) as ModelState)).toEqual([]);
  const log: Changeset[] = [];
  const save = (at: ModelState, command: Command) => {
    const d = current(() => planCommit(at, [], { idempotencyKey: `k${log.length}`, baseRevision: at.revision, actor: { id: "agent:test", name: "Test", kind: "agent" }, command }, () => "2027-01-01T00:00:00.000Z", log));
    if (!d.ok) throw new Error(d.error.message);
    log.push(d.changeset);
    return d.model;
  };
  const saved = save(m, CONNECT);
  const content = (at: ModelState) => Object.values(at.elements).map((e) => ({ ...e, version: 0, authoredRev: null })).sort((a, b) => (a.id < b.id ? -1 : 1));
  expect(content(saved)).toEqual(content(r.model));
  expect(content(save(saved, { type: "undo", revision: saved.revision }))).toEqual(content(m));
});

it("does it from a script, in the steps the server saves", async () => {
  const m = layout({ facing: 37 });
  const script = defineScript({ kind: "route", reads: { all: true }, parameters: {}, run(ctx) { routes.connectInto(ctx, { from: [{ elementId: "u", port: "o" }], into: "main-s1", id: "c" }); } });
  const out = await runScript(script, { slice: sliceModel(m, script.manifest.reads, [], serverProtocol().features), values: {}, scriptHash: "connect-into-angles" });
  if (out.kind !== "edits") throw new Error(out.kind);
  expect(expectJoined(m, apply(m, out.batches.flatMap((b) => b.commands)))).toEqual([90, 90, 90]);
});

describe("an end that faces away from a run lying behind it: a 180° turn back", () => {
  /** A unit at the origin with a main along y at `x`, from `from` to `to`. */
  function behind(facing: number, x: number, from: number, to: number, height = 3000, kind: keyof typeof KINDS = "chw"): ModelState {
    const [systemKind, material] = KINDS[kind];
    return apply({ modelId: "m577u", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "place_part", partId: "u", typeId: "unit", partType: unit(systemKind), levelId: "L1", position: { x: 0, y: 0 }, rotationDeg: facing, mark: "U-1" },
      { type: "route_run", idPrefix: "main", levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 50, material }, system: { id: "sys", kind: systemKind, name: "Main" }, points: [{ x, y: from }, { x, y: to }], elevationMm: height },
    ] as Command[]);
  }

  it.each([
    ["in line with it, past its upstream end", -90, 0, 3],
    ["beside it, past its upstream end", -90, 1500, 3],
    ["square to it, and short of where it starts", 180, 0, 2],
    ["square to it and to one side", 180, 1500, 2],
  ] as const)("joins an end %s", (_, facing, x, count) => {
    const m = behind(facing, x, 2000, 9000);
    const r = does(m, CONNECT);
    if (!r.ok) throw new Error(r.error.message);
    expect(expectJoined(m, r.model)).toEqual(Array.from({ length: count }, () => 90));
    // The outlet's own direction is kept: the first pipe leaves it the way it faces.
    const first = r.model.elements["c-1-s1"];
    if (first?.kind !== "run_segment") throw new Error("no first pipe");
    const l = Math.hypot(first.end.x - first.start.x, first.end.y - first.start.y);
    expect((first.end.x - first.start.x) / l).toBeCloseTo(Math.cos((facing * Math.PI) / 180));
    expect((first.end.y - first.start.y) / l).toBeCloseTo(Math.sin((facing * Math.PI) / 180));
    const [answer] = current(() => planConnectInto(m, CONNECT)).sources;
    expect(answer && !isConnectIntoRefusal(answer) && answer.round).toBe("turned back with 90° elbows");
    const log: Changeset[] = [];
    const commit = (at: ModelState, command: Command) => {
      const d = current(() => planCommit(at, [], { idempotencyKey: `u${log.length}`, baseRevision: at.revision, actor: { id: "agent:test", name: "Test", kind: "agent" }, command }, () => "2027-01-01T00:00:00.000Z", log));
      if (!d.ok) throw new Error(d.error.message);
      log.push(d.changeset);
      return d.model;
    };
    const saved = commit(m, CONNECT);
    expect(added(m, saved).length).toBe(added(m, r.model).length);
    expect(added(m, commit(saved, { type: "undo", revision: saved.revision } as Command))).toEqual([]);
  });

  it("still takes two elbows straight back to a run behind the middle of it", () => {
    const m = layout({ facing: 180 });
    const r = does(m, CONNECT);
    if (!r.ok) throw new Error(r.error.message);
    expect(expectJoined(m, r.model)).toEqual([90, 90]);
  });

  it("says there is no room to turn back, and changes nothing", () => {
    // 60 mm of rise: too little for the two elbows a change of height takes, on any way round.
    const m = behind(-90, 0, 2000, 9000, 3060);
    const before = JSON.stringify(m);
    const r = does(m, CONNECT);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/the run lies behind the way it faces, and no turn back with 90° elbows fits \(.+\)\. Leave room/);
    expect(JSON.stringify(m)).toBe(before);
  });
});
