// SPDX-License-Identifier: Apache-2.0
/**
 * A made-up pump skid of fourteen parts, taken apart along straight lines.
 *
 * `checks.takeApart` tries each piece five ways: up, and both ways along x and
 * y. A piece comes off only when nothing left rests on it and one way is
 * proven clear. Anything stuck is listed with what stops it. Reading the order
 * backwards gives an order the pieces can go in, which is asked again.
 *
 * The order goes on two install sheets, because one holds eight steps. Beside
 * it is the order `documents.proposeInstallSequence` reads from what is
 * mounted on and wired to what. That one puts the controller in before the motor it runs,
 * and stops there, because the controller sits on the cover and the cover isn't in yet.
 * With the cover put in first, the controller fits and the motor is shut out.
 *
 * It is an order the geometry allows, for a person to review. It says nothing
 * about strength, balance, lifting or room for hands and tools. The script
 * applies no order to the parts.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"). `npm run example -- take-apart-skid` has no list of linked
 * models to read, so there it stops at not proven and makes no sheets.
 */
import { building, checks, controls, defineScript, documents, equipment, parts, units } from "@permitzip/bim-script";

const { mm } = units;
/** `on` records what a piece is mounted on. The rest just stand there. Boxes run from the middle of the skid, and up from the floor, in mm: x, then y, then z. */
type Box = readonly [x0: number, x1: number, y0: number, y1: number, z0: number, z1: number];
const SKID: readonly { readonly id: string; readonly name: string; readonly boxes: readonly Box[]; readonly on?: string }[] = [
  { id: "skid-frame", name: "Frame", boxes: [[-1200, 1200, -600, 600, 0, 150]] },
  { id: "skid-pump-plinth", name: "Pump plinth", boxes: [[-800, -250, -250, 250, 150, 250]], on: "skid-frame" },
  { id: "skid-motor-plinth", name: "Motor plinth", boxes: [[150, 700, -250, 250, 150, 250]], on: "skid-frame" },
  { id: "skid-pump", name: "Pump", boxes: [[-780, -260, -200, 200, 250, 650]] },
  { id: "skid-motor", name: "Motor", boxes: [[160, 680, -200, 200, 250, 600]] },
  { id: "skid-bearing", name: "Bearing stand", boxes: [[-200, 100, -120, 120, 150, 500]] },
  { id: "skid-guard", name: "Shaft guard", boxes: [[-240, 140, -200, -180, 150, 560], [-240, 140, 180, 200, 150, 560], [-240, 140, -180, 180, 540, 560]] },
  { id: "skid-tray", name: "Strainer tray", boxes: [[-1150, -850, -200, 200, 150, 180]], on: "skid-frame" },
  { id: "skid-cartridge", name: "Strainer cartridge", boxes: [[-1130, -880, -150, 150, 180, 480]] },
  { id: "skid-hood", name: "Strainer hood", boxes: [[-1150, -850, -200, -180, 180, 500], [-1150, -850, 180, 200, 180, 500], [-870, -850, -180, 180, 180, 500], [-1150, -850, -200, 200, 500, 520]] },
  { id: "skid-valve", name: "Valve", boxes: [[-620, -420, -100, 100, 650, 950]] },
  { id: "skid-actuator", name: "Valve actuator", boxes: [[-600, -440, -80, 80, 950, 1150]] },
  { id: "skid-cover", name: "Cover", boxes: [[-840, -820, -420, 420, 150, 1230], [740, 760, -420, 420, 150, 1230], [-820, 740, -420, -400, 150, 1230], [-820, 740, 400, 420, 150, 1230], [-840, 760, -420, 420, 1230, 1250]], on: "skid-frame" },
  { id: "skid-controller", name: "Motor controller", boxes: [[0, 400, -150, 150, 1250, 1650]] },
];
const NAME = new Map(SKID.map((p) => [p.id, p.name]));
const named = (ids: readonly string[]) => ids.map((id) => NAME.get(id) ?? id).join(", ");
const PER_SHEET = 8;

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  notes: { publicNote: "Worked example: take a made-up pump skid apart along straight lines, check the order backwards, and put it on install sheets for a person to review." },
  async run(ctx) {
    const level = ctx.model.levels().find((l) => l.name === "Level 1")?.id ?? building.level(ctx, { name: "Level 1", elevation: mm(0) });
    // Clear of the Showcase campus.
    const at = (x: number, y: number) => ({ x: mm(700_000 + x), y: mm(620_000 + y) });
    building.floor(ctx, { level, points: [at(-3000, -3000), at(3000, -3000), at(3000, 3000), at(-3000, 3000)], thickness: mm(150) });
    ctx.edit({ type: "save_part_types", label: "Pump skid pieces", types: SKID.map(({ id, name, boxes }) => {
      const type = parts.part(name, { type: "Made up", category: "generic" });
      for (const [x0, x1, y0, y1, z0, z1] of boxes) type.box({ length: mm(x1 - x0), width: mm(y1 - y0), height: mm(z1 - z0) }, { x: mm((x0 + x1) / 2), y: mm((y0 + y1) / 2), base: mm(z0) });
      return { typeId: `example.${id}`, definition: type.build() };
    }) });
    for (const { id, name, on } of SKID) equipment.place(ctx, { id, level, type: `example.${id}`, at: at(0, 0), mark: name, ...(on ? { onPart: on } : {}) });
    controls.link(ctx, { id: "skid-motor-control", controller: "skid-controller", devices: ["skid-motor"], description: "Motor control" });

    const members = SKID.map((p) => p.id);
    const apart = await checks.takeApart(ctx, { pieces: members });
    ctx.report("Taken apart", {
      answer: apart.state,
      rounds: apart.off.map((p) => `${p.round}: ${named([p.partId])}, ${p.direction}`),
      // Free only this far past the skid. What comes after that on the same line is for a person to look at.
      furtherOn: apart.off.flatMap((p) => (p.beyond ? [`${named([p.partId])}: ${p.beyond.id} at ${Math.round(p.beyond.atMm)} mm`] : [])),
      stuck: apart.stuck.map((s) => `${named([s.partId])}: ${s.says}`),
      notHeld: apart.supports.filter((s) => s.state !== "held").map((s) => `${named([s.partId])}: ${s.state}`),
      movesAsked: apart.checks,
    });
    // Nothing short of a whole order that also fits backwards goes on a sheet.
    if (apart.state !== "order-found") return;

    const order = [...apart.off].reverse();
    const titleOf = (id: string) => NAME.get(id) ?? id;
    const note = (direction: string) => (direction === "up" ? "Straight down. Review before use." : `Straight in from ${direction}. Review before use.`);
    for (let from = 0, n = 1; from < order.length; n++) {
      const before = order.slice(0, from).map((p) => p.partId);
      const now = order.slice(from, from + PER_SHEET - (before.length ? 1 : 0));
      const steps = [
        ...(before.length ? [{ title: "Already in place", elements: before, note: "From the sheet before." }] : []),
        ...now.map((p) => ({ title: titleOf(p.partId), elements: [p.partId], note: note(p.direction) })),
      ];
      from += now.length;
      const sheet = documents.installSheet(ctx, { assembly: `Pump skid, part ${n}`, members: [...before, ...now.map((p) => p.partId)], steps, number: `M-74${n}`, name: `PUMP SKID: ORDER FOR REVIEW ${n}` });
      ctx.report(`Sheet M-74${n}`, { steps: steps.map((s) => s.title), complete: sheet.sequence.complete });
    }

    // The order read from connections, asked the same question. Pieces it can't place go last, in the order found above.
    const proposal = documents.proposeInstallSequence(ctx, { assembly: "Pump skid", members });
    const connected = proposal.steps.flatMap((s) => s.elements);
    const rest = order.map((p) => p.partId).filter((id) => !connected.includes(id));
    const asked = await checks.fitOrder(ctx, { order: [...connected, ...rest].map((partId) => ({ partId })) });
    const stopsAt = (a: typeof asked) => {
      const step = a.refusedAt === null ? undefined : a.steps[a.refusedAt];
      return step ? `${titleOf(step.partId)}: ${step.why}, ${named(step.by)}` : null;
    };
    const place = new Map(order.map((p, i) => [p.partId, i]));
    ctx.report("Order from connections", {
      order: connected.map(titleOf),
      notPlaced: proposal.disconnected.map(titleOf),
      // Something it puts first that the geometry needs later.
      disagrees: proposal.edges.filter((e) => (place.get(e.from) ?? 0) > (place.get(e.to) ?? 0)).map((e) => `${titleOf(e.from)} before ${titleOf(e.to)} (${e.reason})`),
      asked: asked.state,
      stopsAt: stopsAt(asked),
      reviewRequired: proposal.reviewRequired,
    });
    // The controller still goes in before the motor it runs, but this time everything it stands on is there.
    const motorLast = await checks.fitOrder(ctx, { order: [...order.filter((p) => p.partId !== "skid-motor"), { partId: "skid-motor" }].map(({ partId }) => ({ partId })) });
    ctx.report("Motor after the controller", { asked: motorLast.state, stopsAt: stopsAt(motorLast) });
    ctx.label("An order the geometry allows, for a person to review");
  },
});
