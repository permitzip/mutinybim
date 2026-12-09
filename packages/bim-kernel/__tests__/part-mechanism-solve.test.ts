/**
 * @jest-environment node
 *
 * Closures that solve (part model schema 3): a turning joint with no value
 * takes it from the closure that holds it, by a closed formula on the branch
 * the closure names. Two loops: a point on a line (one joint), and two
 * points held together (a shoulder and an elbow).
 */
import { applyMat4 as moved } from "@permitzip/bim-geometry";
import { exampleFoldingLeaves, mechanismDims, partDefinition, partTypeDefinitionSchema, partTypeIssues, type PartModel3, type PartTypeDefinition, type ResolvedPartModel } from "../src";
import { solveTurnToLine, solveTwoLinks } from "../src/part-model/closure-solve";
import { messages, model3, placeOf, rect, resolved } from "./part-mechanism-fixtures";

type V3 = readonly [number, number, number];
type Joints = PartModel3["joints"];
type Closures = PartModel3["closures"];
type LineAlong = Extract<Closures[number], { kind: "on_line" }>["line"]["along"];

const RAD = Math.PI / 180;
const at0 = { x: 0, y: 0, z: 0 } as const;

function valueOf(r: ResolvedPartModel, joint: string): number {
  const v = r.joints?.find((j) => j.id === joint)?.value;
  if (typeof v !== "number") throw new Error(`no value for ${joint}`);
  return v;
}

function leaves(change: (m: PartModel3) => PartModel3 = (m) => m): PartTypeDefinition {
  const def = exampleFoldingLeaves();
  return { ...def, model: change(model3(def)) };
}

/** A mechanism of small blocks: one per body id, each drawn at the origin. Only where the joints put them matters here. */
function mechanism(bodies: readonly string[], joints: Joints, closures: Closures, instanceParams: PartTypeDefinition["instanceParams"] = []): PartTypeDefinition {
  return partDefinition("Linkage", {
    typeName: "Linkage",
    category: "generic",
    typeParams: [],
    typeValues: {},
    instanceParams,
    connectors: [],
    geometry: [],
    symbol: [],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "test" },
    model: {
      schema: 3,
      id: "linkage",
      referencePlanes: [],
      sketches: bodies.map((b) => rect(`${b}_sk`, "base", 0, 0, 10, 10)),
      profiles: bodies.map((b) => ({ id: `${b}_p`, name: b, sketch: `${b}_sk`, outer: { edges: [`${b}_sk_rect`] } })),
      features: bodies.map((b) => ({ kind: "extrude" as const, id: `${b}_f`, name: b, operation: "join" as const, profile: `${b}_p`, start: 0, end: 10 })),
      symbols: [],
      planDisplay: "model",
      types: [],
      bodies: bodies.map((b) => ({ id: b, name: b, features: [`${b}_f`] })),
      joints,
      closures,
    },
  });
}

/** How far an angle is from a whole number of turns, degrees. */
function wholeTurns(deg: number): number {
  return Math.abs(deg - 360 * Math.round(deg / 360));
}

const drive = [{ name: "swing", label: "Swing", kind: "angle" as const, default: 0 }];

describe("a point on a line solves one turning joint", () => {
  it("the folding leaves need no formula for the fold hinge: 901 states match the closed form", () => {
    const def = leaves();
    expect(partTypeIssues(def)).toEqual([]);
    expect(model3(def).joints.find((j) => j.id === "fold")).not.toHaveProperty("value");
    const W = 1200;
    let worst = 0;
    let open = 0;
    let turnOff = 0;
    for (let i = 0; i <= 900; i++) {
      const deg = (90 * i) / 900;
      const r = resolved(def, { fold_q: i / 900 });
      expect(r.issues).toEqual([]);
      const free = moved(placeOf(r, "second"), [2 * W, 0, 0]);
      worst = Math.max(worst, Math.hypot(free[0] - 2 * W * Math.cos(deg * RAD), free[1], free[2]));
      open = Math.max(open, ...(r.closures ?? []).map((c) => c.openMm));
      // The solved turn is the one a person would have written: twice the pivot's, the other way. A leaf folded flat is half a turn either way round.
      const fold = valueOf(r, "fold");
      turnOff = Math.max(turnOff, Math.min(Math.abs(fold + 2 * deg), Math.abs(fold - 360 + 2 * deg)));
    }
    expect(worst).toBeLessThan(1e-6);
    expect(open).toBeLessThan(1e-6);
    expect(turnOff).toBeLessThan(1e-6);
    expect(resolved(def, { fold_q: 0.5 }).joints?.find((j) => j.id === "fold")?.solvedBy).toBe("on_track");
  });

  it("folded flat, the line only touches the circle: there is one answer and the model takes it", () => {
    // At 90° the fold hinge is one leaf's width from the track and the second leaf is one leaf's width long.
    const r = resolved(leaves(), { fold_q: 1 });
    expect(r.issues).toEqual([]);
    const free = moved(placeOf(r, "second"), [2400, 0, 2100]);
    expect(Math.hypot(free[0], free[1])).toBeLessThan(1e-9);
    expect(Math.abs(valueOf(r, "fold"))).toBeCloseTo(180, 9);
    // With limits, the solved turn reads inside them.
    const limited = leaves((m) => ({ ...m, joints: m.joints.map((j) => (j.id === "fold" && j.kind === "revolute" ? { ...j, limits: { min: -180, max: 0 } } : j)) }));
    expect(messages(limited, { fold_q: 1 })).toBe("");
    expect(valueOf(resolved(limited, { fold_q: 1 }), "fold")).toBeCloseTo(-180, 9);
    // However many whole turns the limits need: flat (0°) reads -720° when the limits are -900° to -700°.
    const wound = leaves((m) => ({ ...m, joints: m.joints.map((j) => (j.id === "fold" && j.kind === "revolute" ? { ...j, limits: { min: -900, max: -700 } } : j)) }));
    expect(messages(wound, { fold_q: 0 })).toBe("");
    expect(valueOf(resolved(wound, { fold_q: 0 }), "fold")).toBeCloseTo(-720, 9);
    // Both branches give that one answer.
    const other = leaves((m) => ({ ...m, closures: m.closures.map((c) => (c.solve ? { ...c, solve: { ...c.solve, branch: -1 as const } } : c)) }));
    const back = moved(placeOf(resolved(other, { fold_q: 1 }), "second"), [2400, 0, 2100]);
    expect(Math.hypot(back[0] - free[0], back[1] - free[1])).toBeLessThan(1e-9);
  });

  it("the branch is the closure's, and the part never leaves it", () => {
    // Branch -1: the free end back over the pivot, the other place the leaf's end meets the track.
    const other = leaves((m) => ({ ...m, closures: m.closures.map((c) => (c.solve ? { ...c, solve: { ...c.solve, branch: -1 as const } } : c)) }));
    let last = Infinity;
    for (let i = 1; i <= 900; i++) {
      const out = moved(placeOf(resolved(leaves(), { fold_q: i / 900 }), "second"), [2400, 0, 0]);
      const back = moved(placeOf(resolved(other, { fold_q: i / 900 }), "second"), [2400, 0, 0]);
      expect(Math.hypot(back[0], back[1])).toBeLessThan(1e-9);
      // Out along the track the free end comes steadily in: no jump to the other answer.
      expect(out[0]).toBeLessThanOrEqual(last + 1e-9);
      expect(last === Infinity ? 0 : last - out[0]).toBeLessThan(5);
      last = out[0];
    }
  });

  // A leaf on an offset hinge, a second leaf hung off its far face, and a pin on the second leaf in a track set at an angle.
  const HX = -200;
  const HY = 160;
  const U = 1250;
  const T = 57;
  const L2 = 1040;
  const TR = 57;
  const ALONG = { x: -2195, y: 217, z: 0 } as const;
  const offset = (branch: 1 | -1, along: LineAlong = ALONG, trackShift = 0): PartTypeDefinition =>
    mechanism(
      ["first", "second"],
      [
        { kind: "revolute", id: "pivot", name: "Pivot", parent: "ground", child: "first", axis: { at: { x: HX, y: HY, z: 0 }, along: "z" }, value: { param: "swing" } },
        { kind: "revolute", id: "fold", name: "Fold hinge", parent: "first", child: "second", axis: { at: { x: HX + U, y: HY - T, z: 0 }, along: "z" } },
      ],
      [{ kind: "on_line", id: "pin", name: "Pin in the track", point: { body: "second", at: { x: HX + U + L2, y: HY - T + TR, z: 0 } }, line: { body: "ground", at: { x: HX + U + L2, y: HY - T + TR + trackShift, z: 0 }, along }, solve: { joints: ["fold"], branch } }],
      drive,
    );

  it("a track set at an angle: the pin stays in it, the leaf stays its length, and the fold follows the arcsine closed form", () => {
    const def = offset(-1);
    expect(partTypeIssues(def)).toEqual([]);
    const d = [ALONG.x / Math.hypot(ALONG.x, ALONG.y), ALONG.y / Math.hypot(ALONG.x, ALONG.y)] as const;
    const pin0 = [HX + U + L2, HY - T + TR] as const;
    const slope = ALONG.y / ALONG.x;
    const intercept = pin0[1] - slope * pin0[0];
    let worst = 0;
    let previous: number | null = null;
    for (let i = 0; i <= 950; i++) {
      const swing = i / 10;
      const r = resolved(def, { swing });
      expect(r.issues).toEqual([]);
      const pin = moved(placeOf(r, "second"), [pin0[0], pin0[1], 0]);
      const hinge = moved(placeOf(r, "first"), [HX + U, HY - T, 0]);
      // On the line, and still one leaf from the hinge.
      expect(Math.abs((pin[0] - pin0[0]) * d[1] - (pin[1] - pin0[1]) * d[0])).toBeLessThan(1e-9);
      expect(Math.hypot(pin[0] - hinge[0], pin[1] - hinge[1])).toBeCloseTo(Math.hypot(L2, TR), 9);
      // Branch -1: the pin is back along the line from the hinge's foot on it, at every state.
      expect((pin[0] - hinge[0]) * d[0] + (pin[1] - hinge[1]) * d[1]).toBeLessThan(0);
      // The second leaf's angle to the part, from the closed form written out by hand (the principal arcsine).
      const beta = (Math.asin((intercept - hinge[1] + slope * hinge[0]) / Math.hypot(L2 + slope * TR, TR - slope * L2)) - Math.atan2(TR - slope * L2, L2 + slope * TR)) / RAD;
      worst = Math.max(worst, wholeTurns(valueOf(r, "fold") + swing - beta));
      // No jump between states (a turn reads in (-180°, 180°], so half a turn either way is the same place).
      if (previous !== null) expect(wholeTurns(valueOf(r, "fold") - previous)).toBeLessThan(0.5);
      previous = valueOf(r, "fold");
    }
    expect(worst).toBeLessThan(1e-9);
  });

  it("a loop the leaf can't close is refused in words, with how far short it is", () => {
    // The track moved 2 m further out than the second leaf can reach.
    const far = offset(-1, ALONG, 2000);
    expect(messages(far, { swing: 0 }, "metric")).toMatch(/Closure "Pin in the track" can't close: "Fold hinge" carries its point 1 042 mm from its axis, and the line comes no nearer than 2 149 mm \(1 108 mm out of reach\)/);
    expect(messages(far, { swing: 0 })).toMatch(/carries its point 3'-5" from its axis, and the line comes no nearer than 7'-0 5\/8" \(3'-7 5\/8" out of reach\)/);
    // Refused once: the closure doesn't also report how far open the drawn position is.
    expect(resolved(far, { swing: 0 }).issues).toHaveLength(1);
    expect(resolved(far, { swing: 0 }).joints?.find((j) => j.id === "fold")?.value).toBeNull();
  });

  it("short of closing by no more than the closure's tolerance, it holds the nearest answer", () => {
    // Folded flat with the track 0.005 mm beyond the leaf's reach: inside the default 0.01 mm.
    const nudge = (byMm: number) => leaves((m) => ({ ...m, closures: m.closures.map((c) => (c.kind === "on_line" ? { ...c, line: { ...c.line, at: { ...c.line.at, y: -byMm } } } : c)) }));
    const near = resolved(nudge(0.005), { fold_q: 1 });
    expect(near.issues).toEqual([]);
    expect(near.closures?.[0]?.openMm).toBeCloseTo(0.005, 6);
    expect(messages(nudge(0.02), { fold_q: 1 }, "metric")).toMatch(/can't close: .*\(less than 0\.1 mm out of reach\)/);
  });

  it("a loop that doesn't pin the joint down is refused, each in its own words", () => {
    const onAxis = offset(-1);
    const pinOnAxis: PartTypeDefinition = { ...onAxis, model: { ...model3(onAxis), closures: model3(onAxis).closures.map((c) => (c.kind === "on_line" ? { ...c, point: { ...c.point, at: { x: HX + U, y: HY - T, z: 50 } } } : c)) } };
    expect(messages(pinOnAxis)).toMatch(/Closure "Pin in the track" can't be solved: its point is on "Fold hinge"'s axis, so turning "Fold hinge" doesn't move it/);
    expect(messages(offset(-1, "z"))).toMatch(/can't be solved: its line runs along "Fold hinge"'s axis, so the turn never crosses it/);
    expect(messages(offset(-1, { x: 1, y: 0, z: 0.2 }))).toMatch(/can't be solved: its line isn't square to "Fold hinge"'s axis/);
    // Said once, though the closure is read twice (to solve, then to check).
    expect(resolved(offset(-1, { x: 0, y: 0, z: 0 })).issues.map((i) => i.message)).toEqual([expect.stringMatching(/its line's direction has no length/)]);
    expect(resolved(offset(-1, { x: { formula: "nope + 1" }, y: 1, z: 0 })).issues).toHaveLength(1);
    // A direction a hair off square (a millimetre in ten kilometres) is the line square to the axis.
    expect(messages(offset(-1, { x: ALONG.x, y: ALONG.y, z: 0.0002 }), { swing: 40 })).toBe("");
  });

  it("a line on a moving body is solved where that body now is", () => {
    // The track rides on a slide; the fold hinge follows it.
    const def = mechanism(
      ["first", "second", "carriage"],
      [
        { kind: "revolute", id: "pivot", name: "Pivot", parent: "ground", child: "first", axis: { at: at0, along: "z" }, value: 30 },
        { kind: "revolute", id: "fold", name: "Fold hinge", parent: "first", child: "second", axis: { at: { x: 1000, y: 0, z: 0 }, along: "z" } },
        { kind: "prismatic", id: "lift", name: "Lift", parent: "ground", child: "carriage", axis: { at: at0, along: "y" }, value: { param: "swing" } },
      ],
      [{ kind: "on_line", id: "pin", name: "Pin", point: { body: "second", at: { x: 2000, y: 0, z: 0 } }, line: { body: "carriage", at: at0, along: "x" }, solve: { joints: ["fold"], branch: 1 } }],
      drive,
    );
    for (const lift of [0, 100, 400]) {
      const r = resolved(def, { swing: lift });
      expect(r.issues).toEqual([]);
      const pin = moved(placeOf(r, "second"), [2000, 0, 0]);
      expect(pin[1]).toBeCloseTo(lift, 9);
      expect(pin[0]).toBeGreaterThan(1000 * Math.cos(30 * RAD));
    }
  });
});

describe("two points held together solve a shoulder and an elbow", () => {
  // A leaf swings about the origin. An arm of two links runs from a pivot on the leaf to a pin on the fixed piece.
  const P = 200;
  const A = 300;
  const B = 350;
  const PIN = [P - B, A] as const;
  const arm = (branch: 1 | -1, change: { linkB?: number; pin?: readonly [number, number] } = {}): PartTypeDefinition => {
    const pin = change.pin ?? PIN;
    return mechanism(
      ["leaf", "link_a", "link_b"],
      [
        { kind: "revolute", id: "hinge", name: "Hinge", parent: "ground", child: "leaf", axis: { at: at0, along: "z" }, value: { param: "swing" } },
        { kind: "revolute", id: "shoulder", name: "Arm pivot", parent: "leaf", child: "link_a", axis: { at: { x: P, y: 0, z: 0 }, along: "z" } },
        { kind: "revolute", id: "elbow", name: "Elbow", parent: "link_a", child: "link_b", axis: { at: { x: P, y: A, z: 0 }, along: "z" } },
      ],
      [{ kind: "coincident", id: "pinned", name: "Arm end on the pin", a: { body: "link_b", at: { x: P - (change.linkB ?? B), y: A, z: 0 } }, b: { body: "ground", at: { x: pin[0], y: pin[1], z: 0 } }, solve: { joints: ["shoulder", "elbow"], branch } }],
      drive,
    );
  };

  it("closes at every degree, on the elbow its branch names", () => {
    for (const branch of [1, -1] as const) {
      const def = arm(branch);
      expect(partTypeIssues(def)).toEqual([]);
      let open = 0;
      let lastElbow: V3 | null = null;
      for (let deg = 0; deg <= 90; deg++) {
        const r = resolved(def, { swing: deg });
        expect(r.issues).toEqual([]);
        open = Math.max(open, r.closures?.[0]?.openMm ?? Infinity);
        const shoulder = [P * Math.cos(deg * RAD), P * Math.sin(deg * RAD)] as const;
        const elbow = moved(placeOf(r, "link_a"), [P, A, 0]);
        // The elbow is one link from the shoulder and one from the pin.
        expect(Math.hypot(elbow[0] - shoulder[0], elbow[1] - shoulder[1])).toBeCloseTo(A, 9);
        expect(Math.hypot(elbow[0] - PIN[0], elbow[1] - PIN[1])).toBeCloseTo(B, 9);
        // Branch 1: to the left of the line from the shoulder to the pin, seen from above. -1: to the right.
        const side = (PIN[0] - shoulder[0]) * (elbow[1] - shoulder[1]) - (PIN[1] - shoulder[1]) * (elbow[0] - shoulder[0]);
        expect(Math.sign(side)).toBe(branch);
        if (lastElbow) expect(Math.hypot(elbow[0] - lastElbow[0], elbow[1] - lastElbow[1])).toBeLessThan(20);
        lastElbow = elbow;
        expect(r.joints?.filter((j) => j.solvedBy === "pinned").map((j) => j.id)).toEqual(["shoulder", "elbow"]);
      }
      expect(open).toBeLessThan(1e-9);
    }
  });

  it("an arm too short, or too long to fold in, is refused with its reach", () => {
    expect(messages(arm(1, { linkB: P - 100 }), { swing: 0 }, "metric")).toMatch(/Closure "Arm end on the pin" can't close: "Arm pivot" and "Elbow" reach 400 mm at most, and the point to reach is 461 mm away \(61 mm out of reach\)/);
    expect(messages(arm(1, { pin: [P + 10, 0] }), { swing: 0 }, "metric")).toMatch(/can't close: "Arm pivot" and "Elbow" fold no nearer than 50 mm to "Arm pivot"'s axis, and the point to reach is 10 mm from it \(40 mm too near\)/);
  });

  it("stretched straight or folded back there is one elbow, and both branches give it", () => {
    // The pin exactly at full reach from the shoulder, then exactly at the fold-back distance.
    for (const pin of [[P + A + B, 0], [P + (B - A), 0]] as const) {
      const ends = ([1, -1] as const).map((branch) => {
        const r = resolved(arm(branch, { pin }), { swing: 0 });
        expect(r.issues).toEqual([]);
        expect(r.closures?.[0]?.openMm).toBeLessThan(1e-9);
        return moved(placeOf(r, "link_a"), [P, A, 0]);
      });
      expect(Math.hypot((ends[0]?.[0] ?? 0) - (ends[1]?.[0] ?? 1), (ends[0]?.[1] ?? 0) - (ends[1]?.[1] ?? 1))).toBeLessThan(1e-6);
    }
  });

  it("loops that don't pin the arm down are refused, each in its own words", () => {
    const base = arm(1);
    const withJoints = (change: (j: Joints[number]) => Joints[number]): PartTypeDefinition => ({ ...base, model: { ...model3(base), joints: model3(base).joints.map(change) } });
    const withClosure = (change: (c: Extract<Closures[number], { kind: "coincident" }>) => Closures[number]): PartTypeDefinition => ({ ...base, model: { ...model3(base), closures: model3(base).closures.map((c) => (c.kind === "coincident" ? change(c) : c)) } });
    expect(messages(withJoints((j) => (j.id === "elbow" && j.kind === "revolute" ? { ...j, axis: { ...j.axis, at: { x: P, y: 0, z: 0 } } } : j)))).toMatch(/can't be solved: "Elbow"'s axis is on "Arm pivot"'s, so the link between them has no length/);
    expect(messages(withClosure((c) => ({ ...c, a: { ...c.a, at: { x: P, y: A, z: 0 } } })))).toMatch(/can't be solved: its point is on "Elbow"'s axis, so the link that carries it has no length/);
    expect(messages(arm(1, { linkB: A, pin: [P, 0] }))).toMatch(/can't be solved: the point to reach is on "Arm pivot"'s axis, so every turn of "Arm pivot" reaches it as well as any other/);
    // Off the axis by less than the closure's tolerance still has a direction: only a length too small to point is on it.
    expect(messages(arm(1, { linkB: A, pin: [P + 0.004, 0.003] }))).toBe("");
    expect(messages(arm(1, { linkB: A, pin: [P + 1e-12, 0] }))).toMatch(/the point to reach is on "Arm pivot"'s axis/);
    expect(messages(arm(1, { linkB: A, pin: [P + 0.5, 0] }))).toBe("");
    expect(messages(withJoints((j) => (j.id === "elbow" && j.kind === "revolute" ? { ...j, axis: { ...j.axis, along: "x" as const } } : j)))).toMatch(/"Arm pivot" turns about z and "Elbow" about x; the two must turn about the same direction/);
    expect(messages(withJoints((j) => (j.id === "elbow" ? { ...j, parent: "leaf" } : j)))).toMatch(/solves "Arm pivot" then "Elbow", so "Elbow" must ride on body "link_a", the one "Arm pivot" moves \(the shoulder first, then the elbow\)/);
    expect(messages(withClosure((c) => ({ ...c, b: { ...c.b, body: "link_a" } })))).toMatch(/one of its points must be on body "link_b", the one "Elbow" moves, and the other on a body neither joint moves/);
  });
});

describe("what a solving closure may name", () => {
  const solveWith = (joints: string[], change: (m: PartModel3) => PartModel3 = (m) => m): PartTypeDefinition => leaves((m) => change({ ...m, closures: m.closures.map((c) => ({ ...c, solve: { joints, branch: 1 as const } })) }));

  it("a joint is set by its value or solved by one closure, never both, never neither", () => {
    expect(messages(solveWith(["pivot"]))).toMatch(/"Pivot" has a value and Closure "Second leaf's free end on the track" solves it too; give the joint a value or let the closure solve it, not both/);
    expect(messages(leaves((m) => ({ ...m, closures: m.closures.map(({ solve: _solve, ...c }) => c) })))).toMatch(/"Fold hinge" has no value: give it one, or name it in the solve of the closure that holds it/);
    expect(messages(leaves((m) => ({ ...m, closures: [...m.closures, ...m.closures.map((c) => ({ ...c, id: "again", name: "Again" }))] })))).toMatch(/"Fold hinge" is solved by closure "Second leaf's free end on the track" and by closure "Again"; one closure solves a joint/);
    expect(messages(solveWith(["nope"]))).toMatch(/solves joint nope, which doesn't exist/);
    // A closure whose solve was refused says so once; it doesn't also report how far open the drawn position is.
    expect(resolved(solveWith(["nope"])).issues.filter((i) => /is open by/.test(i.message))).toEqual([]);
    expect(messages(solveWith(["fold", "pivot"]))).toMatch(/solves 2 joints; a point held on a line sets one turning joint/);
  });

  it("only turning joints are solved, and the point is on the body the joint moves", () => {
    const slide = solveWith(["fold"], (m) => ({ ...m, joints: m.joints.map((j) => (j.id === "fold" ? { kind: "prismatic" as const, id: j.id, name: j.name, parent: j.parent, child: j.child, axis: { at: at0, along: "x" as const } } : j)) }));
    expect(messages(slide)).toMatch(/solves "Fold hinge", which slides; a closure solves turning joints, so give "Fold hinge" a value/);
    const bare = leaves((m) => ({ ...m, closures: [], joints: m.joints.map((j) => (j.id === "fold" ? { kind: "prismatic" as const, id: j.id, name: j.name, parent: j.parent, child: j.child, axis: { at: at0, along: "x" as const } } : j)) }));
    expect(messages(bare)).toMatch(/"Fold hinge" slides and has no value: give it one \(a closure solves turning joints only\)/);
    const fixed = solveWith(["fold"], (m) => ({ ...m, joints: m.joints.map((j) => (j.id === "fold" ? { kind: "fixed" as const, id: j.id, name: j.name, parent: j.parent, child: j.child } : j)) }));
    expect(messages(fixed)).toMatch(/solves "Fold hinge", which is fixed/);
    const elsewhere = leaves((m) => ({ ...m, closures: m.closures.map((c) => (c.kind === "on_line" ? { ...c, point: { ...c.point, body: "first" } } : c)) }));
    expect(messages(elsewhere)).toMatch(/solves "Fold hinge", so its point must be on body "Second leaf", the one "Fold hinge" moves/);
    const riding = leaves((m) => ({ ...m, closures: m.closures.map((c) => (c.kind === "on_line" ? { ...c, line: { ...c.line, body: "second" } } : c)) }));
    expect(messages(riding)).toMatch(/solves "Fold hinge", so its line can't be on a body "Fold hinge" moves/);
  });

  it("two closures that wait on each other say so", () => {
    // Each fold hinge's track rides on the other's leaf.
    const ring = mechanism(
      ["a1", "a2", "b1", "b2"],
      [
        { kind: "revolute", id: "ja", name: "A pivot", parent: "ground", child: "a1", axis: { at: at0, along: "z" }, value: 10 },
        { kind: "revolute", id: "fa", name: "A fold", parent: "a1", child: "a2", axis: { at: { x: 100, y: 0, z: 0 }, along: "z" } },
        { kind: "revolute", id: "jb", name: "B pivot", parent: "ground", child: "b1", axis: { at: { x: 500, y: 0, z: 0 }, along: "z" }, value: 10 },
        { kind: "revolute", id: "fb", name: "B fold", parent: "b1", child: "b2", axis: { at: { x: 600, y: 0, z: 0 }, along: "z" } },
      ],
      [
        { kind: "on_line", id: "ca", name: "A on B", point: { body: "a2", at: { x: 200, y: 0, z: 0 } }, line: { body: "b2", at: at0, along: "x" }, solve: { joints: ["fa"], branch: 1 } },
        { kind: "on_line", id: "cb", name: "B on A", point: { body: "b2", at: { x: 700, y: 0, z: 0 } }, line: { body: "a2", at: at0, along: "x" }, solve: { joints: ["fb"], branch: 1 } },
      ],
    );
    expect(messages(ring)).toMatch(/can't be solved before body "a2" is placed, and that body waits on the closure; give one of the joints between them a value/);
  });

  it("a ring of joints met while a closure is solving is the joints' own fault, in whatever order the bodies are listed", () => {
    // The line is on a body whose joints lead round in a ring and never back to the fixed piece.
    for (const order of [["d", "a", "b"], ["a", "b", "d"]]) {
      const def = mechanism(
        order,
        [
          { kind: "revolute", id: "ja", name: "JA", parent: "b", child: "a", axis: { at: at0, along: "z" }, value: 10 },
          { kind: "revolute", id: "jb", name: "JB", parent: "a", child: "b", axis: { at: at0, along: "z" }, value: 10 },
          { kind: "revolute", id: "jd", name: "JD", parent: "ground", child: "d", axis: { at: at0, along: "z" } },
        ],
        [{ kind: "on_line", id: "c", name: "C", point: { body: "d", at: { x: 100, y: 0, z: 0 } }, line: { body: "a", at: at0, along: "x" }, solve: { joints: ["jd"], branch: 1 } }],
      );
      expect(messages(def)).toMatch(/rides on itself through joint/);
      expect(messages(def)).not.toMatch(/waits on the closure/);
    }
  });

  it("the same joint twice, and a joint already refused, are each said once", () => {
    const twice = mechanism(
      ["a", "b"],
      [
        { kind: "revolute", id: "s", name: "S", parent: "ground", child: "a", axis: { at: at0, along: "z" } },
        { kind: "revolute", id: "e", name: "E", parent: "a", child: "b", axis: { at: { x: 100, y: 0, z: 0 }, along: "z" } },
      ],
      [{ kind: "coincident", id: "c", name: "C", a: { body: "b", at: { x: 200, y: 0, z: 0 } }, b: { body: "ground", at: { x: 150, y: 50, z: 0 } }, solve: { joints: ["s", "s"], branch: 1 } }],
    );
    expect(messages(twice)).toMatch(/Closure "C" names joint s twice; it solves two different joints, the shoulder then the elbow/);
    // A joint the model refused (it moves a body that isn't there) isn't then called missing by the closure that names it.
    const refused = leaves((m) => ({ ...m, joints: m.joints.map((j) => (j.id === "fold" ? { ...j, child: "third" } : j)) }));
    expect(messages(refused)).toMatch(/moves body third, which doesn't exist/);
    expect(messages(refused)).not.toMatch(/solves joint fold, which doesn't exist/);
  });

  it("the stored shape reads back, and the dimensions motion reads include a slanted line's direction", () => {
    const def = mechanism(
      ["first", "second"],
      [
        { kind: "revolute", id: "pivot", name: "Pivot", parent: "ground", child: "first", axis: { at: at0, along: "z" }, value: { param: "swing" } },
        { kind: "revolute", id: "fold", name: "Fold", parent: "first", child: "second", axis: { at: { x: 100, y: 0, z: 0 }, along: "z" } },
      ],
      [{ kind: "on_line", id: "pin", name: "Pin", point: { body: "second", at: { x: 200, y: 0, z: 0 } }, line: { body: "ground", at: at0, along: { x: 1, y: { param: "rise" }, z: 0 } }, solve: { joints: ["fold"], branch: 1 } }],
      [...drive, { name: "rise", label: "Rise", kind: "number" as const, default: 0 }],
    );
    // What is stored is what was written: the solve statement and the slanted direction survive the schema.
    const stored = partTypeDefinitionSchema.parse(JSON.parse(JSON.stringify(def)));
    expect(stored.model).toEqual(def.model);
    expect(model3(stored).closures[0]).toMatchObject({ solve: { joints: ["fold"], branch: 1 }, line: { along: { x: 1, y: { param: "rise" }, z: 0 } } });
    expect(model3(stored).joints[1]).not.toHaveProperty("value");
    expect(partTypeIssues(def)).toEqual([]);
    const dims = mechanismDims(model3(def));
    expect(dims).toContainEqual({ param: "rise" });
    expect(dims).not.toContain(undefined);
    // A parameter only the line's direction names is still one the part must have.
    const missing = mechanism(model3(def).bodies.map((b) => b.id), model3(def).joints, model3(def).closures, drive);
    expect(partTypeIssues(missing).map((i) => i.message).join("\n")).toMatch(/rise/);
    expect(messages(def, { swing: 20, rise: 0.1 })).toBe("");
  });
});

describe("the closed forms on their own", () => {
  const k: V3 = [0, 0, 1];

  it("a point on a line: both crossings, the touch, and the miss", () => {
    const base = { axisAt: [0, 0, 0] as V3, axis: k, point: [5, 0, 0] as V3, lineAt: [0, 3, 0] as V3, lineAlong: [1, 0, 0] as V3, toleranceMm: 0.01 };
    const out = solveTurnToLine({ ...base, branch: 1 });
    const back = solveTurnToLine({ ...base, branch: -1 });
    expect(out).toEqual({ deg: expect.closeTo(Math.atan2(3, 4) / RAD, 12) });
    expect(back).toEqual({ deg: expect.closeTo(Math.atan2(3, -4) / RAD, 12) });
    expect(solveTurnToLine({ ...base, lineAt: [0, 5, 0], branch: 1 })).toEqual({ deg: 90 });
    expect(solveTurnToLine({ ...base, lineAt: [0, 5, 0], branch: -1 })).toEqual({ deg: 90 });
    expect(solveTurnToLine({ ...base, lineAt: [0, 5.005, 0], branch: -1 })).toEqual({ deg: 90 });
    expect(solveTurnToLine({ ...base, lineAt: [0, 5.02, 0], branch: 1 })).toMatchObject({ refused: "unreachable", reason: "too_far" });
    // Lengths too large to multiply give a refusal, never a turn that isn't a number.
    expect(solveTurnToLine({ ...base, point: [1e155, 0, 0], lineAt: [0, 1e154, 0], branch: 1 })).toEqual({ refused: "degenerate", reason: "not_finite" });
  });

  it("two links: a 3-4-5 arm on either side", () => {
    const base = { axis: k, shoulderAt: [0, 0, 0] as V3, elbowAt: [3, 0, 0] as V3, tip: [7, 0, 0] as V3, target: [5, 0, 0] as V3, toleranceMm: 0.01 };
    const left = solveTwoLinks({ ...base, branch: 1 });
    const right = solveTwoLinks({ ...base, branch: -1 });
    if ("refused" in left || "refused" in right) throw new Error("refused");
    // The right angle is at the elbow: the first link 3, the second 4, the reach 5.
    expect(left.shoulderDeg).toBeCloseTo(Math.atan2(4, 3) / RAD, 12);
    expect(left.elbowDeg).toBeCloseTo(-90, 12);
    expect(right.shoulderDeg).toBeCloseTo(-Math.atan2(4, 3) / RAD, 12);
    expect(right.elbowDeg).toBeCloseTo(90, 12);
    expect(solveTwoLinks({ ...base, target: [7.005, 0, 0], branch: 1 })).toEqual({ shoulderDeg: 0, elbowDeg: 0 });
    expect(solveTwoLinks({ ...base, target: [8, 0, 0], branch: 1 })).toMatchObject({ refused: "unreachable", reason: "too_far", shortMm: 1 });
    expect(solveTwoLinks({ ...base, target: [0.5, 0, 0], branch: 1 })).toMatchObject({ refused: "unreachable", reason: "too_near", shortMm: 0.5 });
    // Folded back on itself to a target the closure's tolerance away from the shoulder: one elbow, not a target on the axis.
    const folded = solveTwoLinks({ axis: k, shoulderAt: [0, 0, 0], elbowAt: [100, 0, 0], tip: [1, 0, 0], target: [0, 1, 0], branch: 1, toleranceMm: 1 });
    if ("refused" in folded) throw new Error(folded.reason);
    expect(folded.shoulderDeg).toBeCloseTo(90, 9);
    expect(Math.abs(folded.elbowDeg)).toBeCloseTo(0, 9);
    expect(solveTwoLinks({ ...base, elbowAt: [1e160, 0, 0], tip: [2e160, 0, 0], target: [1e160, 1e160, 0], branch: 1 })).toEqual({ refused: "degenerate", reason: "not_finite" });
  });
});
