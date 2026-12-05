/** @jest-environment node */
import {
  DEFAULT_SETTINGS,
  asElementId,
  branchFitsTrunk,
  collectBranchElements,
  collectRunElements,
  executeCommand,
  orphanedFittingReason,
  validateModel,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type PartTypeDefinition,
  type Revision,
  type RunFitting,
  type RunSegment,
  type RunSize,
} from "../src";

const FT = 304.8;
const IN = 25.4;

const SUPPLY = { id: "sa-1", kind: "supply_air" as const, name: "Supply Air" };

function baseModel(): ModelState {
  return {
    modelId: "routing-topology-cleanup",
    revision: 0 as Revision,
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

function run(m: ModelState, cmds: readonly Command[]): ModelState {
  return withUpgradePolicy(() => true, () => {
    let cur = m;
    for (const cmd of cmds) {
      const res = executeCommand(cur, cmd);
      if (!res.ok) throw new Error(`${cmd.type} refused: ${res.error.message}`);
      cur = { ...res.model, revision: (cur.revision + 1) as Revision };
    }
    return cur;
  });
}

function tryCmd(m: ModelState, cmd: Command) {
  return withUpgradePolicy(() => true, () => executeCommand(m, cmd));
}

const DIFFUSER_DEF: PartTypeDefinition = {
  familyName: "Supply Diffuser",
  typeName: "10in Neck",
  category: "air_terminal",
  geometry: [{ kind: "box", center: [0, 0, 0], size: [600, 600, 150] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
  connectors: [
    {
      id: "inlet",
      label: "Inlet",
      domain: "duct",
      systemKind: "supply_air",
      position: [0, 0, 75],
      direction: [0, 0, 1],
      shape: "round",
      diameter: Math.round(10 * IN),
    },
  ],
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  tagFields: [],
  source: { kind: "cut_sheet", fileName: "test.pdf" },
};

describe("routing topology, orphan auto-pruning, face-aware branch fit, and straight vertical drops", () => {
  const diffuser = { id: "test:supply-diffuser@1", definition: DIFFUSER_DEF };

  it("auto-prunes floating elbows, dead hosted takeoffs, and attached tags when deleting branch segments", () => {
    let m = run(baseModel(), [
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "create_view", viewId: "v-plan", name: "L1 Plan", viewType: "floor_plan", props: { level: "L1" } },
      { type: "save_part_types", types: [{ typeId: diffuser.id, definition: diffuser.definition }] },
      {
        type: "place_part",
        partId: "sd-1",
        typeId: diffuser.id,
        levelId: "L1",
        position: { x: 18 * FT, y: 10 * FT },
        offsetMm: 9 * FT,
        mark: "SD-1",
      },
      {
        type: "route_run",
        idPrefix: "trunk",
        levelId: "L1",
        domain: "duct",
        size: { shape: "rect", width: Math.round(16 * IN), height: Math.round(12 * IN) },
        elevationMm: 11 * FT,
        system: SUPPLY,
        points: [{ x: 0, y: 0 }, { x: 30 * FT, y: 0 }],
      },
      {
        type: "route_run",
        idPrefix: "br",
        levelId: "L1",
        domain: "duct",
        size: { shape: "round", diameter: Math.round(8 * IN) },
        elevationMm: 11 * FT,
        system: SUPPLY,
        from: { kind: "run_branch", segmentId: "trunk-s1" },
        points: [{ x: 10 * FT, y: 0 }, { x: 10 * FT, y: 10 * FT }, { x: 18 * FT, y: 10 * FT }],
        to: { kind: "part", partId: "sd-1", connectorId: "inlet" },
      },
    ]);

    const fittings = Object.values(m.elements).filter((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("br-"));
    const elbow = fittings.find((f) => f.fittingType === "elbow");
    const takeoff = fittings.find((f) => f.host?.segmentId === "trunk-s1");
    expect(elbow).toBeDefined();
    expect(takeoff).toBeDefined();

    // Attach a tag onto the elbow to verify tag cleanup cascades with pruned fittings.
    m = run(m, [
      {
        type: "add_drawing_item",
        itemId: "tag-elbow",
        ownerId: "v-plan",
        shape: "tag",
        points: [{ x: 10 * FT, y: 10 * FT }],
        tag: { elementId: elbow!.id, template: "mark", leader: false },
      },
    ]);

    const brSegIds = Object.values(m.elements)
      .filter((e): e is RunSegment => e.kind === "run_segment" && e.id.startsWith("br-"))
      .map((e) => e.id);
    expect(brSegIds.length).toBeGreaterThanOrEqual(2);

    // Delete ONLY the branch segments (without naming the attached elbows, transitions, or trunk takeoff).
    const res = tryCmd(m, { type: "delete_elements", ids: brSegIds, policy: "disconnect" });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unexpected refusal");

    expect((res.summary ?? []).join("; ")).toContain("Pruned");
    for (const f of fittings) {
      expect(res.model.elements[f.id]).toBeUndefined();
    }
    expect(res.model.elements["tag-elbow"]).toBeUndefined();

    // Trunk survives intact with zero dead branch references.
    const trunk = res.model.elements["trunk-s1"];
    expect(trunk?.kind).toBe("run_segment");
    expect(trunk?.kind === "run_segment" ? trunk.branches ?? [] : []).toEqual([]);

    expect(validateModel(res.model)).toEqual([]);
  });

  it("preserves refuse policy when deleting a trunk that still hosts live branches", () => {
    const m = run(baseModel(), [
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      {
        type: "route_run",
        idPrefix: "trunk",
        levelId: "L1",
        domain: "duct",
        size: { shape: "rect", width: Math.round(16 * IN), height: Math.round(12 * IN) },
        elevationMm: 10 * FT,
        system: SUPPLY,
        points: [{ x: 0, y: 0 }, { x: 30 * FT, y: 0 }],
      },
      {
        type: "route_run",
        idPrefix: "br",
        levelId: "L1",
        domain: "duct",
        size: { shape: "round", diameter: Math.round(8 * IN) },
        elevationMm: 10 * FT,
        system: SUPPLY,
        from: { kind: "run_branch", segmentId: "trunk-s1" },
        points: [{ x: 10 * FT, y: 0 }, { x: 10 * FT, y: 8 * FT }],
      },
    ]);

    const refused = tryCmd(m, { type: "delete_elements", ids: ["trunk-s1"], policy: "refuse" });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe("has_dependents");
  });

  it("collects branches and runs cleanly via collectBranchElements and collectRunElements", () => {
    const m = run(baseModel(), [
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "save_part_types", types: [{ typeId: diffuser.id, definition: diffuser.definition }] },
      {
        type: "place_part",
        partId: "sd-1",
        typeId: diffuser.id,
        levelId: "L1",
        position: { x: 16 * FT, y: 10 * FT },
        offsetMm: 9 * FT,
        mark: "SD-1",
      },
      {
        type: "route_run",
        idPrefix: "trunk",
        levelId: "L1",
        domain: "duct",
        size: { shape: "rect", width: Math.round(16 * IN), height: Math.round(12 * IN) },
        elevationMm: 11 * FT,
        system: SUPPLY,
        points: [{ x: 0, y: 0 }, { x: 30 * FT, y: 0 }],
      },
      {
        type: "route_run",
        idPrefix: "br",
        levelId: "L1",
        domain: "duct",
        size: { shape: "round", diameter: Math.round(8 * IN) },
        elevationMm: 11 * FT,
        system: SUPPLY,
        from: { kind: "run_branch", segmentId: "trunk-s1" },
        points: [{ x: 10 * FT, y: 0 }, { x: 10 * FT, y: 10 * FT }, { x: 16 * FT, y: 10 * FT }],
        to: { kind: "part", partId: "sd-1", connectorId: "inlet" },
      },
    ]);

    const fromPart = collectBranchElements(m.elements, { partId: asElementId("sd-1"), connectorId: "inlet" });
    expect(fromPart.trunkIds).toEqual(["trunk-s1"]);
    expect(fromPart.takeoffIds.length).toBe(1);
    expect(fromPart.segmentIds.length).toBeGreaterThanOrEqual(2);
    expect(fromPart.freedParts).toEqual([{ partId: "sd-1", connectorId: "inlet" }]);
    expect(fromPart.elementIds).not.toContain("trunk-s1");

    const byPrefix = collectRunElements(m.elements, { prefix: "br" });
    expect([...byPrefix.elementIds].sort()).toEqual([...fromPart.elementIds].sort());
  });

  it("flags pre-existing floating elbows and dead hosted tees/wyes in validateModel and orphanedFittingReason", () => {
    const m = run(baseModel(), [
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      {
        type: "route_run",
        idPrefix: "trunk",
        levelId: "L1",
        domain: "duct",
        size: { shape: "rect", width: Math.round(16 * IN), height: Math.round(12 * IN) },
        elevationMm: 10 * FT,
        system: SUPPLY,
        points: [{ x: 0, y: 0 }, { x: 30 * FT, y: 0 }],
      },
      {
        type: "route_run",
        idPrefix: "br",
        levelId: "L1",
        domain: "duct",
        size: { shape: "round", diameter: Math.round(8 * IN) },
        elevationMm: 10 * FT,
        system: SUPPLY,
        from: { kind: "run_branch", segmentId: "trunk-s1" },
        points: [{ x: 10 * FT, y: 0 }, { x: 10 * FT, y: 10 * FT }, { x: 18 * FT, y: 10 * FT }],
      },
    ]);

    const elbow = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.fittingType === "elbow");
    const takeoff = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && !!e.host);
    expect(elbow).toBeDefined();
    expect(takeoff).toBeDefined();

    const poisoned: ModelState = {
      ...m,
      elements: {
        ...m.elements,
        [elbow!.id]: { ...elbow!, ports: elbow!.ports.map(({ link: _drop, ...p }) => p) },
        [takeoff!.id]: {
          ...takeoff!,
          ports: takeoff!.ports.map((p) => {
            if (p.id !== "branch") return p;
            const { link: _drop, ...rest } = p;
            return rest;
          }),
        },
      },
    };

    expect(orphanedFittingReason(poisoned.elements, poisoned.elements[elbow!.id] as RunFitting)).toBe("zero_links");
    expect(orphanedFittingReason(poisoned.elements, poisoned.elements[takeoff!.id] as RunFitting)).toBe("dead_branch_takeoff");

    const issues = validateModel(poisoned).filter((i) => i.message.toLowerCase().includes("orphan") || i.message.toLowerCase().includes("empty branch"));
    expect(issues.flatMap((i) => i.elementIds)).toEqual([takeoff!.id]);
  });

  it("enforces face-aware branch fit on flat-sided trunks and allows straight vertical bottom/top drops with empty points", () => {
    const flatTrunk: RunSize = { shape: "rect", width: Math.round(12 * IN), height: Math.round(6 * IN) };
    const tenRound: RunSize = { shape: "round", diameter: Math.round(10 * IN) };
    const fourteenRound: RunSize = { shape: "round", diameter: Math.round(14 * IN) };

    expect(branchFitsTrunk(tenRound, flatTrunk, "side", true).ok).toBe(false);
    expect(branchFitsTrunk(tenRound, flatTrunk, "bottom", true).ok).toBe(true);
    expect(branchFitsTrunk(tenRound, flatTrunk, "top", true).ok).toBe(true);
    expect(branchFitsTrunk(fourteenRound, flatTrunk, "bottom", true).ok).toBe(false);

    let m = run(baseModel(), [
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "save_part_types", types: [{ typeId: diffuser.id, definition: diffuser.definition }] },
      {
        type: "place_part",
        partId: "sd-under",
        typeId: diffuser.id,
        levelId: "L1",
        position: { x: 12 * FT, y: 0 },
        offsetMm: 9 * FT,
        mark: "SD-1",
      },
      {
        type: "route_run",
        idPrefix: "flat",
        levelId: "L1",
        domain: "duct",
        size: flatTrunk,
        elevationMm: 11 * FT,
        system: SUPPLY,
        points: [{ x: 0, y: 0 }, { x: 24 * FT, y: 0 }],
      },
    ]);

    // Side takeoff of 10" round off 12"×6" trunk: face-aware branchFitsTrunk sees the 6" side
    // height, so route_run auto-narrows the tap to fit the 6" side and inserts a transition
    // rather than placing an oversize 10" tap sticking out past the 6" wall.
    const sideRes = tryCmd(m, {
      type: "route_run",
      idPrefix: "side-narrow",
      levelId: "L1",
      domain: "duct",
      size: tenRound,
      elevationMm: 11 * FT,
      system: SUPPLY,
      from: { kind: "run_branch", segmentId: "flat-s1" },
      points: [{ x: 12 * FT, y: 0 }, { x: 12 * FT, y: 8 * FT }],
    });
    expect(sideRes.ok).toBe(true);
    if (sideRes.ok) {
      const sideTap = Object.values(sideRes.model.elements).find(
        (e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("side-narrow") && (e.fittingType === "tap" || e.fittingType === "tee"),
      );
      expect(sideTap).toBeDefined();
      const tapDia = sideTap!.ports[0]!.size.shape === "round" ? sideTap!.ports[0]!.size.diameter : 0;
      expect(tapDia).toBeLessThanOrEqual(Math.round(6 * IN) + 1);
      expect(validateModel(sideRes.model)).toEqual([]);
    }

    // Straight vertical bottom-face drop with `points: []` directly to diffuser beneath trunk centreline SUCCEEDS with a full 10" tap!
    m = run(m, [
      {
        type: "route_run",
        idPrefix: "drop-1",
        levelId: "L1",
        domain: "duct",
        size: tenRound,
        elevationMm: 11 * FT,
        system: SUPPLY,
        from: { kind: "run_branch", segmentId: "flat-s1", face: "bottom" },
        points: [],
        to: { kind: "part", partId: "sd-under", connectorId: "inlet" },
      },
    ]);
    const bottomTap = Object.values(m.elements).find(
      (e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("drop-1") && (e.fittingType === "tap" || e.fittingType === "tee"),
    );
    expect(bottomTap).toBeDefined();
    expect(bottomTap!.ports[0]!.size).toEqual(tenRound);

    const dropSegs = Object.values(m.elements).filter((e): e is RunSegment => e.kind === "run_segment" && e.id.startsWith("drop-1-"));
    expect(dropSegs).toHaveLength(1);
    const tap = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.host?.segmentId === "flat-s1");
    expect(tap?.host?.face).toBe("bottom");
    expect(validateModel(m)).toEqual([]);

    // Resizing trunk width below 10" refuses because of the 10" bottom tap, while keeping width 12" succeeds!
    const resizeTooNarrow = tryCmd(m, {
      type: "resize_run",
      segmentId: "flat-s1",
      profile: { shape: "rect", width: Math.round(8 * IN), height: Math.round(6 * IN) },
    });
    expect(resizeTooNarrow.ok).toBe(false);
    const resizeTallEnough = tryCmd(m, {
      type: "resize_run",
      segmentId: "flat-s1",
      profile: { shape: "rect", width: Math.round(12 * IN), height: Math.round(8 * IN) },
    });
    expect(resizeTallEnough.ok).toBe(true);
  });
});
