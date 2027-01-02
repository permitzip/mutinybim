// SPDX-License-Identifier: Apache-2.0
/**
 * Heating water pipe sized from its flow (#4851). A source and three coils at 5, 15 and 30 gpm on a supply and a
 * return main, all drawn 2 in. steel. `plumbing.sizeSystem` sizes each pipe as the smallest size within the
 * friction limit (4 ft of head per 100 ft) and the velocity limit for its size (4 ft/s to 2 in., 6 to 3 in., 8
 * above): the defaults of the Mechanical add-on's pump head calculation, changeable for the project with
 * `plumbing.setHydronicSizing`.
 *
 * The supply is sized by Darcy-Weisbach at 180 °F, the default, which reads the water's temperature: 1, 1-1/4
 * and 2-1/2 in. The return by Hazen-Williams: 1, 1-1/2 and 2-1/2 in. The 2 in. main fails both: 4.8 ft/s is over
 * its 4 ft/s. It only proposes here; pass `apply: true` to write the sizes. It sizes pipe, not the pump.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server ("run this script"), or
 * `npm run example -- hydronic-size-from-flow`.
 */
import { building, defineScript, plumbing, routes, units } from "@permitzip/bim-script";

const { mm, ft } = units;
const IN = 25.4;
/** Heights of the two mains and the ports on each unit, so a return branch passes over the supply main. */
const HEIGHT = { supply: 700, return: 1100 } as const;

export default defineScript({
  kind: "route",
  notes: { publicNote: "Size a heating water loop's pipes from each coil's flow." },
  reads: { all: true, calc: ["plumbing.size_system"] },
  parameters: {},
  run(ctx) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const supply = { id: ctx.id("hws"), kind: "heating_water_supply", name: "Heating water supply (sizing demo)" } as const;
    const ret = { id: ctx.id("hwr"), kind: "heating_water_return", name: "Heating water return (sizing demo)" } as const;

    /** A unit with both ports facing one way: a source sends supply out, a coil takes it in. */
    const unit = (name: string, direction: [number, number, number], source: boolean, gpm?: number) => ({
      familyName: source ? "Heating water source" : "Heating coil",
      typeName: `${name} (sizing demo)`,
      category: "mechanical_equipment" as const,
      typeParams: [], typeValues: {}, instanceParams: [],
      connectors: ([["supply", supply], ["return", ret]] as const).map(([port, system]) => ({
        id: port, label: port === "supply" ? "HWS" : "HWR", domain: "pipe" as const, systemKind: system.kind,
        position: [direction[0] * 300, direction[1] * 300, HEIGHT[port]] as [number, number, number], direction,
        shape: "round" as const, diameter: 2 * IN, flowDirection: source === (port === "supply") ? ("out" as const) : ("in" as const),
        ...(gpm === undefined ? {} : { flow: gpm }),
      })),
      geometry: [{ kind: "box" as const, center: [0, 0, 900] as [number, number, number], size: [600, 600, 1800] as [number, number, number] }],
      symbol: [{ kind: "rect" as const, center: [0, 0] as [number, number], size: [600, 600] as [number, number] }],
      tagFields: ["mark"],
      source: { kind: "builtin" as const, libraryVersion: "example" },
    });
    const place = (id: string, mark: string, x: number, y: number, direction: [number, number, number], source: boolean, gpm?: number) => {
      ctx.edit({ type: "place_part", partId: id, typeId: `demo.hydronic.${id}`, partType: unit(mark, direction, source, gpm), levelId: level, position: { x: x * 304.8, y: y * 304.8 }, offsetMm: 0, mark });
      return id;
    };
    const source = place(ctx.id("src"), "SRC-1", 0, 0, [1, 0, 0], true);
    const coils = [
      { id: place(ctx.id("hc-a"), "HC-A", 13, 10, [0, -1, 0], false, 5), x: 13 },
      { id: place(ctx.id("hc-b"), "HC-B", 26, 10, [0, -1, 0], false, 15), x: 26 },
    ];
    const last = place(ctx.id("hc-c"), "HC-C", 40, 0, [-1, 0, 0], false, 30);

    for (const [port, system] of [["supply", supply], ["return", ret]] as const) {
      const spec = { level, domain: "pipe", size: routes.pipe(mm(2 * IN), "steel"), system, height: mm(HEIGHT[port]) } as const;
      const main = routes.along(ctx, { ...spec, from: routes.atConnector(source, port), to: routes.atConnector(last, port), points: [] });
      for (const c of coils) routes.branch(ctx, { ...spec, trunk: main.segment(1), points: [{ x: ft(c.x), y: ft(0) }], to: routes.atConnector(c.id, port) });
    }

    // The supply by Darcy-Weisbach at its own temperature, the return by Hazen-Williams.
    plumbing.setSystemDesign(ctx, supply.id, { frictionMethod: "darcy", waterTempF: 180 });
    plumbing.setSystemDesign(ctx, ret.id, { frictionMethod: "hazen_williams" });
    // The project's limits. These are the defaults, written out so a project can change them.
    plumbing.setHydronicSizing(ctx, { maxFrictionFtPer100Ft: 4, velocityLimits: [{ maxNominalIn: 2, maxFps: 4 }, { maxNominalIn: 3, maxFps: 6 }, { maxNominalIn: 24, maxFps: 8 }] });

    const sized = [supply, ret].map((system) => plumbing.sizeSystem(ctx, { system: system.id, plumbingEdition: "2021" }));
    for (const s of sized) if (!s.ok) throw new Error(s.reason ?? `Sizing ${s.systemName} failed.`);
    ctx.report("Heating water pipe sized from its flow", sized.map((s) => ({
      system: s.systemName,
      method: s.hydronic?.frictionMethod,
      gpmAtSource: s.totalLoad,
      pipes: s.proposals.map((p) => ({ pipe: p.segmentId, carries: p.carries, drawn: p.currentLabel, needed: p.proposedLabel, ftPer100Ft: p.frictionFtPer100Ft, fps: p.velocityFps, limitFps: p.velocityLimitFps, governs: p.governs })),
    })));
    ctx.label(`Heating water: ${sized.map((s) => `${s.systemName} ${s.changes.length} of ${s.proposals.length} pipes resize`).join("; ")}`);
  },
});
