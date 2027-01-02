// SPDX-License-Identifier: Apache-2.0
/**
 * Feeder wire measured along its drawn conduit (#4839, Showcase E-172).
 *
 * A switchboard and two panels 10 m apart, each fed by a 225 A feeder of
 * three 4/0 phases, a 4/0 neutral and a #4 ground, in 1-1/2 in. EMT that goes
 * 20 m out, 10 m across and 20 m back to the panel's feeder connection.
 *
 * - H2's feeder has all three runs assigned. They are its whole route, so the
 *   takeoff measures the wire along the conduit's centerline, bends included.
 * - H3's feeder has only the first run assigned. The takeoff keeps the
 *   right-angle estimate between the two pieces of equipment, and its
 *   MEASURED FROM column says it is estimated and why the conduit wasn't used.
 *
 * routes.serviceRoute says, for each feeder, whether its conduit is the whole
 * route and how long it is. Neither length allows for tails or slack at the
 * equipment. Voltage drop and fault current read their own lengths and do not
 * change.
 *
 * Run it: `npm run example -- feeder-conduit-length`, or paste it to an
 * assistant connected to the MutinyBIM tool server.
 */
import { building, cost, defineScript, documents, equipment, routes, units, type PlacedPart } from "@permitzip/bim-script";

const m = units.m;
// Far from the Showcase campus.
const X0 = 900;
const Y0 = 900;
const at = (x: number, y: number) => ({ x: m(X0 + x), y: m(Y0 + y) });
const SCHEDULE = "Feeder Wire Along Drawn Conduit";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Feeder conduit sample", elevation: m(0) });
    const swbd = equipment.place(ctx, { level, type: "builtin:switchboard-800-480@3", at: at(0, 0), mark: "MSB", values: { panel_name: "MSB" } });
    const panel = (mark: string, x: number) => equipment.place(ctx, { level, type: "builtin:panelboard-225-480@3", at: at(x, 0), mark, values: { panel_name: mark } });
    const h2 = panel("H2", 10);
    const h3 = panel("H3", 20);
    const system = { id: "sample-feeders", kind: "power", name: "Sample feeders" } as const;

    // Out of the switchboard's case, out and across, then back and down into the panel's feeder connection.
    const feeder = (to: PlacedPart, mark: string, fromX: number, outM: number, toX: number, positions: readonly number[], assigned: "all" | "first") => {
      const run = routes.along(ctx, {
        id: `sample-emt-${mark}`, level, domain: "conduit", system, size: routes.conduit(units.in(1.5), "emt"), height: m(2),
        points: [at(fromX, 0), at(fromX, outM), at(toX, outM)], to: routes.atConnector(to.id, "feeder"),
      });
      const segments: string[] = [];
      for (let n = 1; ctx.model.find(run.segment(n)); n++) segments.push(run.segment(n));
      const linkId = ctx.id(`feeder-${mark}`);
      ctx.edit({
        type: "create_service_link", linkId, sourceId: swbd.id, positions: [...positions], members: [{ elementId: to.id, connector: "feeder" }],
        description: `Sample feeder to ${mark}`, electrical: { ratingA: 225, conductors: { sets: 1, phaseSize: "4/0", neutralSize: "4/0", groundSize: "4", material: "cu" } },
      });
      routes.assignServiceRuns(ctx, linkId, assigned === "all" ? segments : segments.slice(0, 1));
      return linkId;
    };
    // 20 m out, 10 m across and 20 m back: the issue's example.
    const toH2 = feeder(h2, "H2", 0, 20, 10, [1, 3, 5], "all");
    // Drawn the whole way, but only its first run is assigned.
    const toH3 = feeder(h3, "H3", 0.3, 22, 20, [2, 4, 6], "first");

    documents.schedule(ctx, {
      name: SCHEDULE,
      classes: ["mep.service_link"],
      columns: [
        "description",
        { id: "qto.length", kind: "field", path: "qto.length", heading: "RUN LENGTH", unit: "m" },
        { id: "qto.measured_from", kind: "field", path: "qto.measured_from", heading: "MEASURED FROM" },
      ],
      filters: [{ path: "description", op: "contains", value: "Sample feeder to" }],
      sort: ["description"],
    });

    const route = (linkId: string) => {
      const r = routes.serviceRoute(ctx, linkId);
      return r.status === "complete" ? { status: r.status, lengthM: Math.round(r.lengthMm) / 1000, segments: r.segmentIds.length } : r;
    };
    const round = (v: unknown) => (typeof v === "number" ? Math.round(v * 100) / 100 : v);
    ctx.report("Drawn routes", { H2: route(toH2), H3: route(toH3) });
    ctx.report("Feeder run lengths", documents.scheduleRows(ctx, SCHEDULE).rows.map((r) => ({
      feeder: r.cells["description"], runLengthM: round(r.cells["qto.length"]), measuredFrom: r.cells["qto.measured_from"],
    })));
    // The takeoff lines the wire is priced from: both feeders are #4/0 CU, and one of the two rests on an estimate.
    ctx.report("Wire takeoff", cost.takeoff(ctx, { only: new Set([toH2, toH3]) }).filter((l) => l.classId === "mep.service_link" && l.measure.key !== "qto.count").map((l) => ({
      measure: l.measure.label ?? l.measure.key, size: l.sizeGroup, meters: round(l.value), feeders: l.elementCount,
      estimated: (l.assumed ?? []).map((a) => `${a.elementCount}: ${a.basis}`),
    })));
    ctx.note({ publicNote: "Two sample feeders in EMT: one measured along its whole drawn conduit, one estimated because only part of its conduit is assigned." });
    ctx.label("Feeder wire along its drawn conduit: a whole route measured, a partial one estimated");
  },
});
