/** Read the load shown under Needs after choosing a connection type on Showcase R-01, and the motor loads panel LP-U1 set aside. */
import { defineScript, electrical, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["part", "part_type", "service_link", "service_catalog"] },
  parameters: {},
  run(ctx) {
    const device = ctx.model.find("rec-105");
    if (device?.kind !== "part") {
      ctx.report("Device load", "Open Showcase to check R-01 on E-001.");
      return;
    }
    const panel = ctx.read<{ links: { linkId: string; members: { elementId: string; va: number }[] }[] }>("electrical.loads", { panel: "lp-1" });
    const circuit = panel.links.find((l) => l.members.some((m) => m.elementId === device.id));
    const member = circuit?.members.find((m) => m.elementId === device.id);
    const load = electrical.deviceLoadVa(ctx, device.id);
    ctx.report("R-01 load", {
      device: device.id,
      needsVa: load === null ? null : units.in_(load, "VA"),
      circuitId: circuit?.linkId ?? null,
      memberVa: member?.va ?? null,
    });
    // BP-U1 on E-205 gives 1/2 hp and a typed 500 W. The panel counts the 500 W and keeps the other figure beside it.
    const unit = ctx.read<{ links: { members: { name: string; va: number; motorSetAside?: { hp: number; va?: number } }[] }[]; demand: { notes: string[] } }>("electrical.loads", { panel: "lp-u1", nec_edition: "2023" });
    ctx.report("Motor loads set aside on LP-U1", {
      motors: unit.links.flatMap((l) => l.members).filter((m) => m.motorSetAside).map((m) => ({ name: m.name, countedVa: m.va, setAside: m.motorSetAside })),
      notes: unit.demand.notes.filter((n) => n.includes("typed load")),
    });
  },
});
