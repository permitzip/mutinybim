// SPDX-License-Identifier: Apache-2.0
import { asElementId, threeWayMerge, type Actor, type Command } from "@permitzip/bim-kernel";
import { sequencerLander, type InMemoryBranchHost } from "@permitzip/bim-sync";

const lead: Actor = { id: "maya", name: "Maya Chen", kind: "human" };
const electrical: Actor = { id: "sam", name: "Sam Rivera", kind: "human" };
const mechanical: Actor = { id: "jo", name: "Jo Patel", kind: "human" };
const agent: Actor = { id: "rack-audit", name: "Rack coordination", kind: "agent" };
const milestone = "90% CD · Owner coordination";

function update(id: string, values: Record<string, string>) {
  return { type: "set_parameters", scope: "instance", id: asElementId(id), values } as const;
}

/** Exercise the same stores, fork pins and landing commands as an interactive local session. */
export async function seedShowcaseHistory(host: InMemoryBranchHost) {
  const { main, registry } = host;
  const { modelId } = await main.sequencer.head();
  if ((await registry.versions(modelId)).some(v => v.name === milestone)) return;

  let serial = 0;
  async function edit(target: typeof main, actor: Actor, command: Command, baseRevision?: number) {
    const result = await target.sequencer.submit({
      idempotencyKey: `coordination-${++serial}`,
      actor,
      baseRevision: baseRevision ?? (await target.sequencer.head()).revision,
      clientSessionId: `showcase-${actor.id}`,
      command,
    });
    if (result.status !== "committed") throw new Error(`Showcase history edit ${serial}: ${result.error.message}`);
  }
  async function tag(name: string) {
    await registry.saveVersion({ modelId, name, savedBy: lead.name, revision: (await main.sequencer.head()).revision });
  }
  async function fork(name: string, author: Actor) {
    const base = await main.sequencer.head();
    const ref = await registry.create({ baseModelId: modelId, name, createdBy: author.name, baseRevision: base.revision });
    const copy = await host.open(ref.modelId);
    if (!copy) throw new Error(`Missing showcase branch: ${name}`);
    return { base, ref, copy };
  }
  // Only land independent equipment edits. A conflicting proposal stays open for the user to resolve.
  async function land({ base, ref, copy }: Awaited<ReturnType<typeof fork>>, discipline: string, partial = false) {
    const head = await copy.sequencer.head();
    const current = await main.sequencer.head();
    const changes = await copy.store.changesSince(base.revision);
    const mainChanges = await main.store.changesSince(base.revision);
    const resultSet = threeWayMerge(
      id => base.elements[id] ?? null,
      id => current.elements[id] ?? null,
      id => head.elements[id] ?? null,
      changes.flatMap(c => c.elements.map(el => el.id)),
      mainChanges.flatMap(c => c.elements.map(el => el.id)),
    );
    const writes = resultSet.writes.filter(w => w.record?.partition?.discipline === discipline);
    if (resultSet.conflicts.length || !writes.length || partial !== (writes.length < resultSet.writes.length)) {
      throw new Error(`Unexpected landing scope: ${ref.name}`);
    }
    const result = await sequencerLander({ sequencer: main.sequencer, actor: lead, branchModelId: ref.modelId }).land({
      writes, discipline, add: [], remove: [], label: `Merge ${ref.name}`,
    });
    if (!result.ok) throw new Error(result.message);
    if (!partial) registry.markMerged(ref.modelId);
  }

  // Keep the original rack layout for a geometric comparison against Main.
  const racks = Object.keys((await main.sequencer.head()).elements).filter(id => /^dc-rack-dh[12]-[A-H]\d+$/.test(id)).sort();
  const audit = await fork("Rack power audit · A/B feed assignments", electrical);
  const alternate = await fork("Cooling · Single loop study", mechanical);
  await edit(alternate.copy, mechanical, update("dc-crah-2", { chw_loop: "Single loop" }));
  await registry.close(alternate.ref.modelId);
  const aisle = await fork("Rack layout · Row A service clearance", lead);
  await edit(aisle.copy, lead, {
    type: "move_elements",
    ids: racks.filter(id => id.startsWith("dc-rack-dh1-A")).map(asElementId),
    delta: { x: 0, y: 305 },
  });
  const feeds = await fork("UPS · East hall feeders", electrical);
  await edit(feeds.copy, electrical, update("dc-ups-b2", { serves: "East hall · B feed" }));
  await edit(main, mechanical, update("dc-crah-3", { serves: "East hall · North aisle" }));
  await land(feeds, "electrical");
  await tag("60% CD · Power review");

  const options = await fork("Cooling · Independent secondary loop", mechanical);
  const sleeve = await fork("Cooling · Shared header alternate", mechanical);
  const zone = await fork("Commissioning · Redundant switchboards", electrical);
  await edit(options.copy, mechanical, update("dc-crah-2", { chw_loop: "Secondary CHW" }));
  await edit(sleeve.copy, mechanical, update("dc-crah-2", { chw_loop: "Shared header" }));
  await edit(zone.copy, electrical, update("dc-swbd-a", { serves: "Commissioning load bank" }));
  await registry.close(sleeve.ref.modelId);
  await registry.close(zone.ref.modelId);

  const cooling = await fork("Cooling · West hall isolation", mechanical);
  await edit(cooling.copy, mechanical, update("dc-crah-2", { chw_loop: "West CHW" }));
  await land(cooling, "mechanical");
  const baseline = (await main.sequencer.head()).revision;
  await edit(main, electrical, update("dc-ups-a1", { serves: "West hall · A feed" }));
  await edit(main, mechanical, update("dc-crah-4", { serves: "East hall · South aisle" }), baseline);
  await tag("75% CD · Systems coordination");

  // Several alternatives share a fork, similar names and the same affected records.
  for (const row of "ABCDEFGH") {
    const study = await fork(`Power coordination · Data hall ${row < "E" ? "01" : "02"} · Row ${row}`, electrical);
    const ids = racks.filter(id => id.split("-").pop()?.startsWith(row));
    await edit(study.copy, agent, { type: "batch_edits", label: `Isolate row ${row}`, commands: ids.map(id => update(id, { busway_b: `Reserve B-${row}` })) });
  }
  await edit(main, lead, update("dc-swbd-a", { serves: "West and east halls · Normal A" }));
  // Two paths per rack exceed the 80 commits loaded by default on one lane.
  for (const path of ["a", "b"]) {
    for (const id of racks) {
      await edit(audit.copy, agent, update(id, { [`busway_${path}`]: `BW-${path.toUpperCase()}${id.includes("dh1") ? 1 : 2} · tap ${id.split("-").pop()}` }));
    }
  }

  const bulk = await fork("Electrical · Both halls · Emergency feed transfer and commissioning sequence", electrical);
  await edit(bulk.copy, agent, { type: "batch_edits", label: "Transfer both halls", commands: racks.map(id => update(id, { busway_b: "Temporary generator" })) });
  const joint = await fork("MEP · Phase 2 · Cooling and power handover", lead);
  await edit(joint.copy, electrical, update("dc-ups-a2", { serves: "East hall · A feed" }));
  await edit(joint.copy, mechanical, update("dc-crah-3", { chw_loop: "East CHW" }));
  await land(joint, "electrical", true);
  await tag("Electrical release · Phase 2");

  const west = await fork("Mechanical · West hall · Condensate and chilled water coordination", mechanical);
  await edit(west.copy, mechanical, update("dc-crah-2", { chw_loop: "West CHW · Loop B" }));
  await edit(main, lead, update("dc-swbd-b", { serves: "West and east halls · Standby B" }));
  const east = await fork("Mechanical · East hall · Condensate and chilled water coordination", mechanical);
  for (const id of racks.slice(-6)) await edit(east.copy, agent, update(id, { aisle: "East service aisle" }));
  await edit(west.copy, mechanical, update("dc-crah-2", { serves: "West hall · Service aisle" }));
  await edit(east.copy, mechanical, update("dc-crah-4", { chw_loop: "East CHW" }));
  await tag(milestone);
}
