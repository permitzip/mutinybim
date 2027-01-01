// SPDX-License-Identifier: Apache-2.0
/**
 * Give a VRF branch selector box its refrigerant ports.
 *
 * A type drawn or imported with power only has nowhere for a pipe to join.
 * `parts.addConnectors` adds the ports to the type, and every box already
 * placed has them where it stands, turned with it. Its shape, its power
 * connector and its marks stay as they are.
 *
 * The ports below are made up. How many there are, where they sit, their
 * sizes, and whether a main has two pipes or three differ by product: take
 * them from the maker's drawing. Name each line by what it carries (suction,
 * liquid, discharge) so that the wrong one is refused.
 *
 * Run it: `npm run example -- vrf-branch-box-ports`.
 */
import { building, defineScript, equipment, parts, routes, units } from "@permitzip/bim-script";

const { ft, mm } = units;
const inch = units.in;
const TYPE = "example.branch-box";
const LIQUID = "mechanical.refrigerant_liquid";
const SUCTION = "mechanical.refrigerant_suction";

export default defineScript({
  kind: "route",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Add refrigerant ports to a branch box type and pipe two boxes." });
    const level = building.level(ctx, { name: "Branch box study", elevation: ft(460), buildingStory: false });
    const body = parts.part("Sample branch box", { category: "mechanical_equipment", type: "Power only" });
    body.box({ length: mm(600), width: mm(400), height: mm(300) });
    body.connectorAt({ id: "p", label: "Power", domain: "electrical", systemKind: "power", shape: "round", diameter: mm(21), at: [mm(0), mm(200), mm(150)], facing: [0, 1, 0] });
    ctx.edit({ type: "save_part_types", label: "Sample branch box", types: [{ typeId: TYPE, definition: body.build() }] });
    const boxes = [
      equipment.place(ctx, { level, type: TYPE, at: { x: ft(6), y: ft(5) }, mark: "BS-1" }),
      equipment.place(ctx, { level, type: TYPE, at: { x: ft(20), y: ft(5) }, rotationDeg: 30, mark: "BS-2" }),
    ];

    const ports = [
      { id: "main_liquid", label: "Main liquid", systemKind: LIQUID, diameter: inch(0.5), at: [mm(-300), mm(-100), mm(150)], facing: [-1, 0, 0], flowDirection: "in" },
      { id: "main_suction", label: "Main suction", systemKind: SUCTION, diameter: inch(0.875), at: [mm(-300), mm(100), mm(150)], facing: [-1, 0, 0], flowDirection: "out" },
      { id: "branch_liquid", label: "Branch liquid", systemKind: LIQUID, diameter: inch(0.375), at: [mm(300), mm(-100), mm(150)], facing: [1, 0, 0], flowDirection: "out" },
      { id: "branch_suction", label: "Branch suction", systemKind: SUCTION, diameter: inch(0.625), at: [mm(300), mm(100), mm(150)], facing: [1, 0, 0], flowDirection: "in" },
    ] as const;
    const added = parts.addConnectors(ctx, TYPE, ports.map((p) => ({ ...p, domain: "pipe" as const, shape: "round" as const })));

    for (const box of boxes) {
      for (const p of ports) {
        const at = parts.connectorAt(ctx, box.id, p.id);
        const liquid = p.systemKind === LIQUID;
        routes.along(ctx, {
          level, domain: "pipe", size: routes.pipe(p.diameter, "copper"),
          system: { id: liquid ? "study-liquid" : "study-suction", kind: p.systemKind, name: liquid ? "Liquid (study)" : "Suction (study)" },
          from: box.connector(p.id), points: [at.ahead(ft(4))],
        });
      }
    }
    ctx.report("Ports on the type", added.connectors);
    ctx.label("Refrigerant ports added to a branch box type");
  },
});
