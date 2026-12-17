/** @jest-environment node */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { buildHistoryGraph, collapseHistoryRows } from "@permitzip/bim-kernel";
import { InMemoryBranchHost } from "@permitzip/bim-sync";
import { attach, avery, expectAnswer, settle } from "../../bim-sync/__tests__/support/b8-branch-host";
import { LocalMerges } from "../src/local-merges";
import { seedShowcaseCopies } from "../src/showcase-copies";
import { seedShowcaseHistory } from "../src/showcase-history";

test("the local showcase exercises paged history, rollups, divergent edits and real merge edges", async () => {
  const modelId = "history-test";
  const host = await InMemoryBranchHost.start(createShowcaseDemoModel(modelId), {}, new LocalMerges(modelId));
  await seedShowcaseCopies(host);
  await seedShowcaseHistory(host);
  const main = await host.main.sequencer.head();
  await seedShowcaseHistory(host);
  expect((await host.main.sequencer.head()).revision).toBe(main.revision);
  const branches = await host.registry.list(modelId);
  const versions = await host.registry.versions(modelId);
  expect(branches.filter(b => b.state === "open").length).toBeGreaterThan(16);
  expect(branches.filter(b => b.state === "merged")).toHaveLength(2);
  expect(branches.filter(b => b.state === "closed")).toHaveLength(3);
  expect(new Set(branches.map(b => b.baseRevision)).size).toBeGreaterThan(4);
  expect(versions.length).toBeGreaterThanOrEqual(5);

  const { client } = attach(host.main.hub, avery, "history", { modelId });
  await settle();
  const log = expectAnswer(await client.request({ type: "history_log", limit: 80, includeBranches: true }), "history_log_result");
  client.dispose();
  const graph = buildHistoryGraph({ ...log, mainModelId: modelId, branches, versions });
  const merges = graph.edges.filter(e => e.kind === "merge");
  expect(merges).toHaveLength(3);
  expect(graph.edges.filter(e => e.kind === "fork")).toHaveLength(branches.length);
  expect(log.mainCommits.filter(c => c.mergedFromBranchId)).toHaveLength(3);
  expect(log.mainCommits.some(c => c.rebased)).toBe(true);
  const joint = branches.find(b => b.name.startsWith("MEP · Phase"))!;
  expect(joint.state).toBe("open");
  expect(merges.some(e => e.lineageId === joint.branchId)).toBe(true);
  expect(main.elements["dc-ups-a2"]).toMatchObject({ values: { serves: "East hall · A feed" } });
  expect(main.elements["dc-crah-3"]).not.toMatchObject({ values: { chw_loop: "East CHW" } });

  // The row study changes real electrical membership and the physical
  // assignment on only one side of a dual-fed rack.
  for (const row of ["A", "H"]) {
    const study = branches.find(b => b.name.endsWith("· Row " + row))!;
    const after = (await host.open(study.modelId))!;
    const { elements } = await after.sequencer.head();
    const hall = row === "A" ? 1 : 2;
    for (let i = 1; i <= 6; i++) {
      const rack = main.elements[`dc-rack-dh${hall}-${row}${i}`];
      if (rack?.kind !== "part") throw new Error("Missing rack");
      const a = rack.served!.power_a!, b = rack.served!.power_b!;
      expect(elements[a]).toEqual(main.elements[a]);
      expect(main.elements[b]).toMatchObject({ source: { elementId: "dc-ups-b" + hall } });
      expect(elements[b]).toMatchObject({
        source: { elementId: "dc-ups-b" + (3 - hall) },
        realizedBy: [1, 2, 3, 4].map(n => `reserve-b-${row}-s${n}`),
      });
    }
    expect(elements[`reserve-b-${row}-s4`]?.kind).toBe("run_segment");
    expect(main.elements[`reserve-b-${row}-s4`]).toBeUndefined();
  }
  const standby = branches.find(b => b.name.startsWith("Electrical · Both"))!;
  const standbyHost = (await host.open(standby.modelId))!;
  expect((await standbyHost.sequencer.head()).elements["standby-feed-b"]).toMatchObject({
    kind: "service_link", role: "feeder", source: { elementId: "dc-gen-b" }, members: [{ elementId: "dc-swbd-b", connector: "feeder" }],
    realizedBy: ["standby-b-s1", "standby-b-s2"],
  });
  expect(main.elements["standby-feed-b"]).toBeUndefined();

  const audit = graph.lanes.find(l => l.label.startsWith("Rack power audit"))!;
  expect(log.branchCommits[audit.lineageId]).toHaveLength(80);
  expect(audit.headRevision - audit.baseRevision!).toBeGreaterThan(80);
  const layout = collapseHistoryRows(graph.nodes, graph.edges);
  expect(layout.rows.some(row => row.kind === "group" && row.nodes.length > 60)).toBe(true);
  expect(layout.rowIndexByNodeId.size).toBe(graph.nodes.length);
  const conflict = branches.find(b => b.name.includes("Independent secondary"))!;
  const served = await host.open(conflict.modelId);
  const branch = attach(served!.hub, avery, "conflict", { modelId: conflict.modelId }).client;
  await settle();
  const preview = await branch.mergeRequest({ type: "merge_preview" });
  branch.dispose();
  if (preview.type !== "merge_preview_result") throw new Error(JSON.stringify(preview));
  expect(preview.preview.conflicts).toEqual(expect.arrayContaining([expect.objectContaining({ elementId: "dc-crah-2" })]));
}, 120_000);
