/** @jest-environment node */
import { loadPointId } from "@permitzip/bim-kernel";
import { config, engineFor, FT, IN, Model, SUPPLY } from "./fixtures";

const rule = "open-run-end";

describe("open duct and pipe ends", () => {
  it("reports both bare ends of a duct once and names the exact ports", () => {
    const m = new Model();
    m.duct("sa", SUPPLY, [[5, 5], [25, 5]], 9);
    const hits = engineFor(m.head, []).check({ config: config() }).filter((f) => f.rule === rule);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      severity: "info",
      elementIds: ["sa-s1"],
      at: { level: "Level 1", x_ft: 5, y_ft: 5, z_ft: 9 },
      message: expect.stringContaining("start and end are open"),
    });
  });

  it("reports the open port of an elbow where a segment has been disconnected", () => {
    const m = new Model();
    m.duct("sa", SUPPLY, [[5, 5], [25, 5], [25, 20]], 9);
    const elbow = Object.values(m.head.elements).find((e) => e.kind === "run_fitting" && e.fittingType === "elbow");
    if (elbow?.kind !== "run_fitting") throw new Error("Missing test elbow");
    const port = elbow.ports.find((p) => p.link);
    if (!port) throw new Error("Missing joined test port");
    m.ok({ type: "disconnect_run", elementId: elbow.id, port: port.id });
    const hits = engineFor(m.head, []).check({ config: config() }).filter((f) => f.rule === rule);
    expect(hits.find((f) => f.elementIds.includes(elbow.id))?.message).toContain(`${port.id} is open`);
  });

  it("skips a cap and recognizes a load point on the other end as a terminal", () => {
    const m = new Model();
    m.ok({
      type: "route_run",
      idPrefix: "cw",
      levelId: "lvl-1",
      domain: "pipe",
      size: { shape: "pipe", nominalMm: IN, material: "copper" },
      system: { id: "sys-cw", kind: "domestic_cold_water", name: "Cold water" },
      elevationMm: 9 * FT,
      points: [{ x: 5 * FT, y: 5 * FT }, { x: 25 * FT, y: 5 * FT }],
      capEnd: true,
    });
    const engine = engineFor(m.head, []);
    const bare = engine.check({ config: config() }).filter((f) => f.rule === rule);
    expect(bare.map((f) => f.elementIds)).toEqual([["cw-s1"]]);
    expect(bare[0]?.message).toContain("start is open");

    const before = m.head;
    const added = m.ok({ type: "create_load_point", points: [{ hostId: "cw-s1", port: "start", values: { wsfu_cold: 1 }, mark: "W-1" }] });
    engine.advance(m.head, added);
    expect(engine.check({ config: config() }).filter((f) => f.rule === rule)).toEqual([]);
    const withTerminal = m.head;
    const removed = m.ok({ type: "delete_elements", ids: [loadPointId("cw-s1", "start")], policy: "disconnect" });
    engine.advance(m.head, removed);
    const ids = [...new Set([...added, ...removed])].filter((id) => !before.elements[id]);
    const scope = engine.scopeFor(ids, engine.boxesIn(withTerminal, ids), engine.boxesIn(m.head, ids), 10 * FT);
    expect(engine.run(scope, { config: config(), previous: withTerminal }).filter((f) => f.rule === rule).map((f) => f.elementIds)).toEqual([["cw-s1"]]);
  });
});

describe("orphaned run fittings (warning-level lint gate)", () => {
  const orphanRule = "orphaned-fitting";

  it("flags floating 0-link elbows and dead hosted trunk tees/wyes at warning severity and clears them when deleted", () => {
    const m = new Model();
    m.duct("trunk", SUPPLY, [[0, 0], [30, 0]], 9);
    m.ok({
      type: "route_run",
      idPrefix: "br",
      levelId: "lvl-1",
      domain: "duct",
      size: { shape: "round", diameter: 8 * IN },
      system: SUPPLY,
      elevationMm: 9 * FT,
      from: { kind: "run_branch", segmentId: "trunk-s1" },
      points: [{ x: 10 * FT, y: 0 }, { x: 10 * FT, y: 10 * FT }, { x: 18 * FT, y: 10 * FT }],
    });

    // Healthy routed branch has zero orphaned-fitting warnings.
    expect(engineFor(m.head, []).check({ config: config() }).filter((f) => f.rule === orphanRule)).toEqual([]);

    // Simulate legacy pre-existing abandoned fittings (floating 0-link elbow + dead hosted takeoff).
    const elbow = Object.values(m.head.elements).find((e) => e.kind === "run_fitting" && e.fittingType === "elbow");
    const takeoff = Object.values(m.head.elements).find((e) => e.kind === "run_fitting" && e.host);
    if (elbow?.kind !== "run_fitting" || takeoff?.kind !== "run_fitting") throw new Error("Missing branch fittings");

    const poisoned = {
      ...m.head,
      elements: {
        ...m.head.elements,
        [elbow.id]: { ...elbow, ports: elbow.ports.map(({ link: _drop, ...p }) => p) },
        [takeoff.id]: {
          ...takeoff,
          ports: takeoff.ports.map((p) => {
            if (p.id !== "branch") return p;
            const { link: _drop, ...rest } = p;
            return rest;
          }),
        },
      },
    };
    const hits = engineFor(poisoned, []).check({ config: config() }).filter((f) => f.rule === orphanRule);
    expect(hits).toHaveLength(2);
    expect(hits.every((h) => h.severity === "warning")).toBe(true);
    expect(hits.map((h) => h.elementIds[0]).sort()).toEqual([elbow.id, takeoff.id].sort());

    // Deleting the branch's segments on the live model auto-prunes its elbow + takeoff, leaving zero orphans.
    const brSegs = Object.values(m.head.elements).filter((e) => e.kind === "run_segment" && e.id.startsWith("br-")).map((e) => e.id);
    m.ok({ type: "delete_elements", ids: brSegs, policy: "disconnect" });
    expect(engineFor(m.head, []).check({ config: config() }).filter((f) => f.rule === orphanRule)).toEqual([]);
  });
});
