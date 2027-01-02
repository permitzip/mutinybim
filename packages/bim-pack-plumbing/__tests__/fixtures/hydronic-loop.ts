// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type PartTypeDefinition, type SystemKind } from "@permitzip/bim-kernel";

/**
 * A heating or chilled water loop: a plant and coils on a supply and a return main, each coil on its own takeoff.
 * The coils here draw 5, 15 and 30 gpm, so both mains carry 50. Needs the first-party add-ons installed.
 */
export const PORTS = ["supply", "return"] as const;
export type Port = (typeof PORTS)[number];
export type Service = "heating_water" | "chilled_water" | "hydronic";
/** Heights of the two mains, so neither crosses the other. */
const HEIGHT: Record<Port, number> = { supply: 1000, return: 1600 };
type Direction = PartTypeDefinition["connectors"][number]["direction"];
const EAST: Direction = [1, 0, 0];
const WEST: Direction = [-1, 0, 0];
const SOUTH: Direction = [0, -1, 0];

export interface Unit {
  readonly id: string;
  readonly x: number;
  /** On the mains (0) or north of them, on a takeoff. */
  readonly y: number;
  readonly plant?: boolean;
  readonly gpm?: number;
}

function unitType(service: Service, u: Unit, direction: Direction): PartTypeDefinition {
  return {
    familyName: u.plant ? "Plant" : "Coil",
    typeName: u.id,
    category: "mechanical_equipment",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors: PORTS.map((id) => ({
      id,
      label: id,
      domain: "pipe",
      systemKind: `${service}_${id}` as SystemKind,
      position: [Number(direction[0]) * 300, Number(direction[1]) * 300, HEIGHT[id]],
      direction,
      shape: "round",
      diameter: 50.8,
      flowDirection: (u.plant === true) === (id === "supply") ? "out" : "in",
      ...(u.gpm === undefined ? {} : { flow: u.gpm }),
    })),
    geometry: [{ kind: "box", center: [0, 0, 900], size: [600, 600, 1800] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
  };
}

/** The first unit (or an open end, when it is null) and the last end both mains. Every other unit taps them. */
export function loop(first: Unit | null, others: readonly Unit[], { service = "heating_water" as Service, nominalMm = 50.8 } = {}): ModelState {
  let model: ModelState = { modelId: "return-flow", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const run = (command: Command) => {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
    model = result.model;
  };
  const last = others.at(-1);
  if (!last) throw new Error("A loop needs a coil");
  run({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  for (const u of first ? [first, ...others] : others) {
    const direction = u === first ? EAST : u === last ? WEST : SOUTH;
    run({ type: "place_part", partId: u.id, typeId: `type-${u.id}`, partType: unitType(service, u, direction), levelId: "L1", position: { x: u.x, y: u.y }, offsetMm: 0, mark: u.id });
  }
  for (const port of PORTS) {
    const route = {
      type: "route_run", levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm, material: "steel" },
      system: { id: port, kind: `${service}_${port}` as SystemKind, name: port }, elevationMm: HEIGHT[port],
    } as const;
    const to = { kind: "part", partId: last.id, connectorId: port } as const;
    run(first
      ? { ...route, idPrefix: `${port}-main`, points: [], from: { kind: "part", partId: first.id, connectorId: port }, to }
      : { ...route, idPrefix: `${port}-main`, points: [{ x: 0, y: 0 }], to });
    for (const u of others.slice(0, -1)) {
      run({ ...route, idPrefix: `${port}-${u.id}`, points: [{ x: u.x, y: 0 }], from: { kind: "run_branch", segmentId: `${port}-main-s1` }, to: { kind: "part", partId: u.id, connectorId: port } });
    }
  }
  return model;
}

export const PLANT: Unit = { id: "P-1", x: 0, y: 0, plant: true };
// "C-" sorts before "P-", so an id can't put the plant first by luck.
export const COILS: readonly Unit[] = [{ id: "C-1", x: 4000, y: 3000, gpm: 5 }, { id: "C-2", x: 8000, y: 3000, gpm: 15 }, { id: "C-3", x: 12000, y: 0, gpm: 30 }];

