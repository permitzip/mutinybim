// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Sync-layer tests for cross-branch coordination (#2793):
 * - Server-signed ownership (display name change doesn't orphan human claims)
 * - First claimant leads across concurrent branch sessions
 * - Commit-time element diffing across branches
 * - Restricted copy isolation and access revocation
 * - Snapshot persistence across restart
 * - Manager-only coordination policy enforcement
 */
import {
  asElementId,
  DEFAULT_SETTINGS,
  coordinationPolicyOf,
  exampleRooftopUnit,
  type Actor,
  type ModelState,
} from "@permitzip/bim-kernel";
import {
  BRANCHES_COORDINATION_FEATURE,
  COORDINATION_POLICY_MANAGER_ONLY,
  InMemoryBranchHost,
  InMemoryBranchRegistry,
  InMemoryModelMemberStore,
  NativeModelAuthorizer,
  SyncClient,
  SyncHub,
  agentActor,
  authorizeConnection,
  type CommitOutcome,
} from "../src";
import type { PrincipalLineage } from "../src/authorization";

const MODEL = "coord-campus";
const empty = (modelId: string): ModelState => ({
  modelId,
  revision: 0 as ModelState["revision"],
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
});

const settle = () => new Promise((r) => setTimeout(r, 30));

function connect(hub: SyncHub, actor: Actor, principal: { actorId: string; canWrite: boolean; displayName?: string; canManage?: boolean; lineage?: PrincipalLineage }, name: string) {
  const outcomes: CommitOutcome[] = [];
  const conn = { id: name, send: (data: string) => client.receive(data) };
  const client: SyncClient = new SyncClient(
    { send: (data) => void hub.handle(conn, data), close: () => hub.leave(conn) },
    actor,
    { onOutcome: (_r, o) => outcomes.push(o) },
    60_000,
    { clientSessionId: `${name}-s`, meter: null, modelId: MODEL },
  );
  hub.join(conn, principal);
  client.opened();
  return { client, outcomes, close: () => hub.leave(conn) };
}

describe("cross-branch coordination sync service (#2793)", () => {
  test("the first to claim an area leads, others see old and new values, and the board survives a restart", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const samHuman: Actor = { id: "sam", name: "Sam Lee", kind: "human" };
    const samAgent = agentActor("sam", "claude-1", "Claude");
    const alexAgent = agentActor("alex", "codex-1", "Codex");

    const mainConn = connect(host.main.hub, samHuman, { actorId: "sam", canWrite: true, displayName: "Sam Lee", canManage: true }, "main-sam");
    await settle();
    expect(mainConn.client.coordinationAvailable()).toBe(true);
    expect(BRANCHES_COORDINATION_FEATURE).toBe("branches:coordination");

    // Seed a level and rooftop unit on Main before branching.
    mainConn.client.submit({ type: "create_level", levelId: "roof", name: "Roof", elevationMm: 9000 });
    await settle();
    mainConn.client.submit({
      type: "place_part",
      partId: "rtu-3",
      typeId: "rtu-type",
      partType: { ...exampleRooftopUnit(), typeValues: { ...exampleRooftopUnit().typeValues, weight: 10800 } },
      levelId: "roof",
      position: { x: 1000, y: 2000 },
      mark: "RTU-3",
      values: {},
    });
    await settle();
    expect(mainConn.outcomes.at(-1)?.status).toBe("committed");

    // Create two branches.
    const bStruct = await mainConn.client.request({ type: "branch_create", name: "Structural" });
    const bMech = await mainConn.client.request({ type: "branch_create", name: "Mechanical" });
    expect(bStruct.type).toBe("branch_saved");
    expect(bMech.type).toBe("branch_saved");
    if (bStruct.type !== "branch_saved" || bMech.type !== "branch_saved") return;

    const structServed = (await host.open(bStruct.branch.modelId))!;
    const mechServed = (await host.open(bMech.branch.modelId))!;

    const samConn = connect(structServed.hub, samAgent, { actorId: samAgent.id, canWrite: true, displayName: "Sam Lee" }, "sam-struct");
    const alexConn = connect(mechServed.hub, alexAgent, { actorId: alexAgent.id, canWrite: true, displayName: "Alex Kim" }, "alex-mech");
    await settle();

    // Sam claims Roof framing first.
    const claim1 = await samConn.client.request({
      type: "coordination_claim_set",
      claim: { title: "Roof framing", scope: { disciplines: ["structure"], areas: ["Roof"] } },
    });
    expect(claim1.type).toBe("coordination_state");
    if (claim1.type !== "coordination_state") return;
    expect(claim1.claim?.role).toBe("lead");

    // Alex claims overlapping Roof framing — Sam remains lead, Alex sees the overlap and is supporting.
    const claim2 = await alexConn.client.request({
      type: "coordination_claim_set",
      claim: { title: "Roof framing supports", scope: { disciplines: ["structure"], areas: ["Roof"] } },
    });
    expect(claim2.type).toBe("coordination_state");
    if (claim2.type !== "coordination_state") return;
    expect(claim2.claim?.role).toBe("supporting");
    expect(claim2.overlaps).toHaveLength(1);
    expect(claim2.overlaps?.[0]?.claim.actor.personName).toBe("Sam Lee");

    // Sam records a dependency on rtu-3 weight.
    const dep = await samConn.client.request({
      type: "coordination_dependency_set",
      items: [{ kind: "element", elementIds: ["rtu-3"], fields: ["values.weight"], assumption: "Support beams sized for 10,800 lb" }],
    });
    expect(dep.type).toBe("coordination_state");

    // Alex changes RTU-3 operating weight on Mechanical branch (type param): commit-time capture sends old -> new delta with unit lb to Structural.
    alexConn.client.submit({ type: "set_parameters", id: "rtu-3", scope: "type", values: { weight: 12400 } });
    await settle();
    expect(alexConn.outcomes.at(-1)?.status).toBe("committed");
    const samRead = await samConn.client.request({ type: "coordination_read" });
    expect(samRead.type).toBe("coordination_state");
    if (samRead.type !== "coordination_state") return;
    expect(samRead.view.dependencies[0]?.status).toBe("changed");
    expect(samRead.view.relevantChanges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          matchKind: "declared_dependency",
          sourceLineName: "Mechanical",
          assumption: "Support beams sized for 10,800 lb",
          event: expect.objectContaining({
            deltas: expect.arrayContaining([expect.objectContaining({ field: "typeValues.weight", label: "Operating weight", unit: "lb", previous: 10800, next: 12400 })]),
          }),
        }),
      ]),
    );

    // Alex proposes a sourced decision citing a real open question on Structural.
    samConn.client.submit({
      type: "add_question",
      questions: [{ questionId: "q-curb-sync", number: "Q-CURB", text: "What roof curb height is required for RTU-3?", askOf: "Mechanical", anchor: { elementIds: ["rtu-3"] } }],
    });
    await settle();

    const proposed = await alexConn.client.request({
      type: "coordination_decision_propose",
      questionId: "q-curb-sync",
      title: "RTU-3 curb height",
      decision: "Use 18 in. insulated curb",
      source: { kind: "meeting", title: "OAC #4", excerpt: "SECRET 18 in. curb approved", restricted: true },
      affectsDisciplines: ["structure"],
    });
    expect(proposed.type).toBe("coordination_state");
    if (proposed.type !== "coordination_state" || !proposed.decision) return;
    expect(proposed.decision.status).toBe("proposed");
    expect(proposed.decision.questionText).toBe("What roof curb height is required for RTU-3?");

    // Even Alex's OWN agent connection CANNOT self-confirm over sync (human confirmation required!).
    const agentSelfConfirm = await alexConn.client.request({
      type: "coordination_decision_confirm",
      decisionId: proposed.decision.id,
      expectedSeq: proposed.decision.seq,
      outcome: "confirmed",
    });
    expect(agentSelfConfirm.type).toBe("request_refused");

    // Neither a non-manager editor (Ben) NOR another manager can confirm/reject Alex's agent proposal,
    // And non-manager Ben never sees the restricted source excerpt.
    const benHuman: Actor = { id: "ben", name: "Ben Editor", kind: "human" };
    const benConn = connect(mechServed.hub, benHuman, { actorId: "ben", canWrite: true, displayName: "Ben Editor", canManage: false }, "ben-mech");
    const mgrHuman: Actor = { id: "mgr", name: "Other Manager", kind: "human" };
    const mgrConn = connect(mechServed.hub, mgrHuman, { actorId: "mgr", canWrite: true, displayName: "Other Manager", canManage: true }, "mgr-mech");
    await settle();
    const mgrConfirm = await mgrConn.client.request({
      type: "coordination_decision_confirm",
      decisionId: proposed.decision.id,
      expectedSeq: proposed.decision.seq,
      outcome: "confirmed",
    });
    expect(mgrConfirm.type).toBe("request_refused");
    mgrConn.close();
    const benConfirm = await benConn.client.request({
      type: "coordination_decision_confirm",
      decisionId: proposed.decision.id,
      expectedSeq: proposed.decision.seq,
      outcome: "confirmed",
      shareSource: true,
    });
    expect(benConfirm.type).toBe("request_refused");
    const benReject = await benConn.client.request({
      type: "coordination_decision_confirm",
      decisionId: proposed.decision.id,
      expectedSeq: proposed.decision.seq,
      outcome: "rejected",
    });
    expect(benReject.type).toBe("request_refused");
    const benRead = await benConn.client.request({ type: "coordination_read" });
    expect(JSON.stringify(benRead)).not.toContain("SECRET 18 in. curb approved");
    benConn.close();

    // Confirming without expectedSeq or with a stale expectedSeq after proposal swap is REFUSED.
    const alexHuman: Actor = { id: "alex", name: "Alex Kim", kind: "human" };
    const alexHumanConn = connect(mechServed.hub, alexHuman, { actorId: "alex", canWrite: true, displayName: "Alex Kim", canManage: false }, "alex-human-mech");
    await settle();
    const missingSeqConfirm = await alexHumanConn.client.request({
      type: "coordination_decision_confirm",
      decisionId: proposed.decision.id,
      outcome: "confirmed",
    });
    expect(missingSeqConfirm.type).toBe("request_refused");
    const oldSeq = proposed.decision.seq;
    const swapped = await alexConn.client.request({
      type: "coordination_decision_propose",
      id: proposed.decision.id,
      questionId: "q-curb-sync",
      title: "RTU-3 curb height",
      decision: "Use 18 in. insulated curb (updated)",
      source: { kind: "meeting", title: "OAC #4", excerpt: "SECRET 18 in. curb approved", restricted: true },
      affectsDisciplines: ["structure"],
    });
    expect(swapped.type).toBe("coordination_state");
    if (swapped.type !== "coordination_state" || !swapped.decision) return;
    expect(swapped.decision.seq).toBeGreaterThan(oldSeq);
    const staleConfirm = await alexHumanConn.client.request({
      type: "coordination_decision_confirm",
      decisionId: proposed.decision.id,
      expectedSeq: oldSeq,
      outcome: "confirmed",
    });
    expect(staleConfirm.type).toBe("request_refused");

    // Controlling human (Alex) confirms with exact current seq -> succeeds, resolves real question q-curb-sync, AND broadcasts coordination_changed.
    const cues: number[] = [];
    const unsubCue = samConn.client.onCoordinationChanged((seq) => cues.push(seq));
    const goodConfirm = await alexHumanConn.client.request({
      type: "coordination_decision_confirm",
      decisionId: proposed.decision.id,
      expectedSeq: swapped.decision.seq,
      outcome: "confirmed",
      note: "Confirmed from OAC #4",
    });
    await settle();
    unsubCue();
    expect(goodConfirm.type).toBe("coordination_state");
    if (goodConfirm.type !== "coordination_state") return;
    expect(goodConfirm.decision?.status).toBe("confirmed");
    expect(goodConfirm.decision?.questionResolution).toBe("resolved");
    expect(cues.length).toBeGreaterThanOrEqual(1);

    // Confirming a SECOND contradictory answer against the already-answered question MUST be refused (never falsely claim "Resolved").
    const secondProp = await alexConn.client.request({
      type: "coordination_decision_propose",
      questionId: "q-curb-sync",
      title: "Conflicting 12 in. curb",
      decision: "Use 12 in. curb instead",
      source: { kind: "meeting", title: "OAC #5" },
    });
    expect(secondProp.type).toBe("coordination_state");
    if (secondProp.type === "coordination_state" && secondProp.decision) {
      const conflictConfirm = await alexHumanConn.client.request({
        type: "coordination_decision_confirm",
        decisionId: secondProp.decision.id,
        expectedSeq: secondProp.decision.seq,
        outcome: "confirmed",
      });
      expect(conflictConfirm.type).toBe("request_refused");
    }

    // Verify the actual question record on Structural branch transitioned to "answered" and kept the first confirmed answer.
    const structHead = await structServed.sequencer.head();
    const qAfter = structHead.elements["q-curb-sync"];
    expect(qAfter?.kind).toBe("question");
    if (qAfter?.kind === "question") {
      expect(qAfter.status).toBe("answered");
      expect(qAfter.answer).toContain("Use 18 in. insulated curb");
    }

    // Claim ID hijack from another branch/owner is refused over the protocol.
    const hijackRes = await alexConn.client.request({
      type: "coordination_claim_set",
      claim: { id: claim1.claim!.id, title: "Hijacked claim" },
    });
    expect(hijackRes.type).toBe("request_refused");

    // Snapshot & restore preserves all coordination state durably.
    const snap = JSON.parse(JSON.stringify(host.registry.snapshot())) as ReturnType<typeof host.registry.snapshot>;
    const restoredRegistry = new InMemoryBranchRegistry(undefined, snap);
    const restoredCoord = await restoredRegistry.coordination(MODEL);
    expect(restoredCoord.claims.length).toBe(2);
    expect(restoredCoord.dependencies.length).toBe(1);
    expect(restoredCoord.decisions[0]?.status).toBe("confirmed");

    // Human display-name change preserves claim control.
    const humanClaim = await mainConn.client.request({
      type: "coordination_claim_set",
      claim: { title: "Main review" },
    });
    expect(humanClaim.type).toBe("coordination_state");
    mainConn.close();
    const renamedConn = connect(host.main.hub, { id: "sam", name: "Sam Patel", kind: "human" }, { actorId: "sam", canWrite: true, displayName: "Sam Patel", canManage: true }, "main-sam-renamed");
    await settle();
    const released = await renamedConn.client.request({ type: "coordination_claim_set", claim: null });
    expect(released.type).toBe("coordination_state");
    if (released.type === "coordination_state") {
      expect(released.view.claims.some((c) => c.title === "Main review")).toBe(false);
    }

    alexHumanConn.close();
    samConn.close();
    alexConn.close();
    renamedConn.close();
  });

  test("a branch you can't open stays private, and only a manager can change the policy", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const members = new InMemoryModelMemberStore();
    const MANAGER = "11111111-1111-4111-8111-111111111111";
    const EDITOR = "22222222-2222-4222-8222-222222222222";
    const VIEWER = "33333333-3333-4333-8333-333333333333";
    members.set(MODEL, MANAGER, "manager");
    members.set(MODEL, EDITOR, "editor");
    members.set(MODEL, VIEWER, "viewer");
    const authorizer = new NativeModelAuthorizer(members);

    const openAs = async (id: string, name: string) => {
      const actor: Actor = { id, name, kind: "human" };
      const auth = await authorizeConnection(authorizer, { actor, verifiedUserId: id, modelId: MODEL, token: "t" });
      if (!auth.ok) throw new Error(auth.reason);
      return connect(host.main.hub, actor, auth.principal, name);
    };

    const editor = await openAs(EDITOR, "Editor");
    const manager = await openAs(MANAGER, "Manager");
    const viewer = await openAs(VIEWER, "Viewer");
    await settle();

    // Manager proposes a restricted decision on Main.
    const prop = await manager.client.request({
      type: "coordination_decision_propose",
      title: "Base Building Roof Load Limit",
      decision: "Limit RTU operating weight to 13,000 lb.",
      source: { kind: "document", title: "Confidential Basis of Design", excerpt: "EYES ONLY NATIVE EXCERPT", restricted: true },
    });
    expect(prop.type).toBe("coordination_state");

    // Viewer AND non-proposing editor using real NativeModelAuthorizer MUST see restricted source redacted (fail-closed).
    const viewerRead = await viewer.client.request({ type: "coordination_read" });
    const editorRead = await editor.client.request({ type: "coordination_read" });
    const managerRead = await manager.client.request({ type: "coordination_read" });
    expect(JSON.stringify(viewerRead)).not.toContain("EYES ONLY NATIVE EXCERPT");
    expect(JSON.stringify(editorRead)).not.toContain("EYES ONLY NATIVE EXCERPT");
    expect(JSON.stringify(managerRead)).toContain("EYES ONLY NATIVE EXCERPT");
    if (viewerRead.type === "coordination_state") {
      expect(viewerRead.view.decisions[0]?.sourceRedacted).toBe(true);
      expect(viewerRead.view.decisions[0]?.canConfirm).toBe(false);
    }

    editor.client.submit({ type: "set_coordination_policy", routine: "ask_each_time", expected: "autonomous" });
    await settle();
    expect(editor.outcomes[0]).toMatchObject({ status: "rejected", error: { message: COORDINATION_POLICY_MANAGER_ONLY } });
    expect(coordinationPolicyOf((await host.main.sequencer.head()).settings).routine).toBe("autonomous");

    manager.client.submit({ type: "set_coordination_policy", routine: "ask_each_time", expected: "autonomous" });
    await settle();
    expect(manager.outcomes[0]?.status).toBe("committed");
    expect(coordinationPolicyOf((await host.main.sequencer.head()).settings).routine).toBe("ask_each_time");

    viewer.close();
    editor.close();
    manager.close();
  });

  test("every edit of a burst is reported, agents of one person stay apart, closing the lead's branch promotes the next, and ask-each-time holds agents back", async () => {
    const base = empty(MODEL);
    const host = await InMemoryBranchHost.start(base);
    const mainConn = connect(host.main.hub, { id: "owner", name: "Owner", kind: "human" }, { actorId: "owner", canWrite: true, displayName: "Owner", canManage: true }, "main-owner");
    await settle();

    // Seed a real part_type + RTU-1 on Main at weight 10,800 lb.
    const rtuDef = exampleRooftopUnit();
    mainConn.client.submit({
      type: "create_level",
      levelId: asElementId("L1"),
      name: "Roof",
      elevationMm: 4500,
    });
    mainConn.client.submit({
      type: "place_part",
      partId: asElementId("rtu-1"),
      typeId: "acme.rtu.10k",
      partType: {
        ...rtuDef,
        typeValues: { ...rtuDef.typeValues, weight: 10800 },
      },
      levelId: asElementId("L1"),
      discipline: "mechanical",
      position: { x: 0, y: 0 },
      offsetMm: 0,
      rotationDeg: 0,
      mark: "RTU-1",
      values: {},
    });
    await settle();

    const bIdle = await mainConn.client.request({ type: "branch_create", name: "Idle Legacy Branch" });
    const bMech = await mainConn.client.request({ type: "branch_create", name: "Mechanical" });
    const bStruct = await mainConn.client.request({ type: "branch_create", name: "Structural" });
    const bAlt = await mainConn.client.request({ type: "branch_create", name: "Alt Mechanical" });
    if (bIdle.type !== "branch_saved" || bMech.type !== "branch_saved" || bStruct.type !== "branch_saved" || bAlt.type !== "branch_saved") return;

    const mechServed = (await host.open(bMech.branch.modelId))!;
    const structServed = (await host.open(bStruct.branch.modelId))!;
    const altServed = (await host.open(bAlt.branch.modelId))!;

    // Two distinct agents for the SAME person with identical display name "Local agent" stay distinct.
    const mechAgent1 = agentActor("alex", "run-aaa", "Local agent");
    const mechAgent2 = agentActor("alex", "run-bbb", "Local agent");
    const structAgent = agentActor("sam", "run-struct", "Codex Structural");
    const mechConn1 = connect(mechServed.hub, mechAgent1, { actorId: mechAgent1.id, canWrite: true, displayName: "Alex" }, "m1");
    const mechConn2 = connect(altServed.hub, mechAgent2, { actorId: mechAgent2.id, canWrite: true, displayName: "Alex" }, "m2");
    const structConn = connect(structServed.hub, structAgent, { actorId: structAgent.id, canWrite: true, displayName: "Sam" }, "s1");
    await settle();

    const c1 = await mechConn1.client.request({ type: "coordination_claim_set", claim: { title: "RTU sizing", scope: { disciplines: ["mechanical"], areas: ["Roof"], elementIds: ["rtu-1"] } } });
    const c2 = await mechConn2.client.request({ type: "coordination_claim_set", claim: { title: "RTU sizing", scope: { disciplines: ["mechanical"], areas: ["Roof"], elementIds: ["rtu-1"] } } });
    expect(c1.type).toBe("coordination_state");
    expect(c2.type).toBe("coordination_state");
    if (c1.type !== "coordination_state" || c2.type !== "coordination_state") return;
    expect(c1.claim?.role).toBe("lead");
    expect(c2.claim?.role).toBe("supporting");
    // Agent 2 CANNOT overwrite Agent 1's claim ID even though both share person "alex" and name "Local agent".
    const hijackSamePerson = await mechConn2.client.request({
      type: "coordination_claim_set",
      claim: { id: c1.claim!.id, title: "Hijacked" },
    });
    expect(hijackSamePerson.type).toBe("request_refused");

    // Closing the lead branch automatically promotes the earliest remaining supporter to lead.
    const closedLead = await mainConn.client.request({ type: "branch_close", branchId: bMech.branch.branchId });
    expect(closedLead.type).toBe("branch_saved");
    const afterCloseRead = await mechConn2.client.request({ type: "coordination_read" });
    expect(afterCloseRead.type).toBe("coordination_state");
    if (afterCloseRead.type === "coordination_state") {
      const promoted = afterCloseRead.view.claims.find((c) => c.id === c2.claim!.id);
      expect(promoted?.role).toBe("lead");
    }

    // Unreachable targetLine is rejected cleanly; valid branch name resolves to ID.
    const badTarget = await structConn.client.request({
      type: "coordination_dependency_set",
      items: [{ kind: "element", targetLine: "Nonexistent Branch", elementIds: ["rtu-1"], fields: ["weight"], assumption: "Sized for 10,800 lb" }],
    });
    expect(badTarget.type).toBe("request_refused");

    // Even with an untouched idle branch around, recording a dependency starts at "holds" (no false drift!).
    const depSave = await structConn.client.request({
      type: "coordination_dependency_set",
      items: [{ kind: "element", elementIds: ["rtu-1"], fields: ["weight"], assumption: "Roof beams sized for RTU-1 at 10,800 lb" }],
    });
    expect(depSave.type).toBe("coordination_state");
    if (depSave.type !== "coordination_state") return;
    const savedDepId = depSave.view.dependencies[0]!.id;
    expect(depSave.view.dependencies[0]?.status).toBe("holds");

    // Burst of 4 rapid commits on Alt Mechanical — EVERY delta (including weight 10,800 -> 11,200 -> 11,800 -> 12,400) is captured.
    mechConn2.client.submit({ type: "set_parameters", id: "acme.rtu.10k" as import("@permitzip/bim-kernel").ElementId, scope: "type", values: { weight: 11200 } });
    mechConn2.client.submit({ type: "set_parameters", id: "acme.rtu.10k" as import("@permitzip/bim-kernel").ElementId, scope: "type", values: { weight: 11800 } });
    mechConn2.client.submit({ type: "set_parameters", id: "acme.rtu.10k" as import("@permitzip/bim-kernel").ElementId, scope: "type", values: { weight: 12400 } });
    await settle();
    await new Promise((r) => setTimeout(r, 40));

    const structAfterBurst = await structConn.client.request({ type: "coordination_read" });
    expect(structAfterBurst.type).toBe("coordination_state");
    if (structAfterBurst.type !== "coordination_state") return;
    const depAfterBurst = structAfterBurst.view.dependencies.find((d) => d.id === savedDepId);
    expect(depAfterBurst?.status).toBe("changed");
    const weightSteps = structAfterBurst.view.relevantChanges
      .flatMap((r) => r.event.deltas)
      .filter((d) => d.field === "typeValues.weight")
      .map((d) => [d.previous, d.next]);
    expect(weightSteps).toEqual(expect.arrayContaining([[10800, 11200], [11200, 11800], [11800, 12400]]));

    // Controlling human can mark their own agent's dependency reviewed (preserving agent attribution),
    // While an unrelated non-manager human is refused and sees canManage=false.
    const otherHuman: Actor = { id: "pat", name: "Pat", kind: "human" };
    const otherHumanConn = connect(structServed.hub, otherHuman, { actorId: "pat", canWrite: true, displayName: "Pat" }, "s-other");
    await settle();
    const otherRead = await otherHumanConn.client.request({ type: "coordination_read" });
    expect(otherRead.type).toBe("coordination_state");
    if (otherRead.type === "coordination_state") {
      expect(otherRead.view.dependencies.find((d) => d.id === savedDepId)?.canManage).toBe(false);
    }
    const otherRefresh = await otherHumanConn.client.request({
      type: "coordination_dependency_set",
      items: [{ id: savedDepId, kind: "element", elementIds: ["rtu-1"], fields: ["weight"], assumption: "Hijacked refresh" }],
    });
    expect(otherRefresh.type).toBe("request_refused");
    otherHumanConn.close();

    // Controlling human ("sam") refreshes their own agent's dependency from Structural (without editing Structural's own model!),
    // Pulling 12,400 from Alt Mechanical, clearing "changed" -> "holds", and preserving the agent owner so the agent can still update it.
    const samHuman: Actor = { id: "sam", name: "Sam", kind: "human" };
    const samHumanConn = connect(structServed.hub, samHuman, { actorId: "sam", canWrite: true, displayName: "Sam" }, "s-sam");
    await settle();
    const samRefreshed = await samHumanConn.client.request({
      type: "coordination_dependency_set",
      items: [{ id: savedDepId, kind: "element", reviewFromLine: bAlt.branch.branchId, elementIds: ["rtu-1"], fields: ["weight"], assumption: "Roof beams re-checked for RTU-1 at 12,400 lb" }],
    });
    expect(samRefreshed.type).toBe("coordination_state");
    if (samRefreshed.type !== "coordination_state") return;
    const depAfterHuman = samRefreshed.view.dependencies.find((d) => d.id === savedDepId);
    expect(depAfterHuman?.status).toBe("holds");
    expect(depAfterHuman?.actor.kind).toBe("agent");
    samHumanConn.close();

    // Agent can still update its own dependency after its controlling human marked it reviewed.
    const refreshed = await structConn.client.request({
      type: "coordination_dependency_set",
      items: [{ id: savedDepId, kind: "element", elementIds: ["rtu-1"], fields: ["weight"], assumption: "Roof beams verified for RTU-1 at 12,400 lb" }],
    });
    expect(refreshed.type).toBe("coordination_state");
    if (refreshed.type !== "coordination_state") return;
    const depRefreshed = refreshed.view.dependencies.find((d) => d.id === savedDepId);
    expect(depRefreshed?.status).toBe("holds");

    // Setting Main policy to `ask_each_time` blocks unattended agent routine coordination writes AND acknowledgements
    // At the sync boundary, even for branch-only callers without Main read access, while human `onBehalfOfAgent` advances the agent's cursor.
    mainConn.client.submit({ type: "set_coordination_policy", routine: "ask_each_time", expected: "autonomous" });
    await settle();
    const blockedUnderAskEachTime = await structConn.client.request({
      type: "coordination_handoff",
      summary: "Unattended handoff should be blocked",
    });
    expect(blockedUnderAskEachTime.type).toBe("request_refused");
    const blockedAck = await structConn.client.request({ type: "coordination_ack", seenSeq: 1 });
    expect(blockedAck.type).toBe("request_refused");

    // Human-authenticated connection acting `onBehalfOfAgent` (as MCP does after person approval) succeeds and attributes to the agent.
    const samApproved: Actor = { id: "sam", name: "Sam", kind: "human" };
    const samApprovedConn = connect(structServed.hub, samApproved, { actorId: "sam", canWrite: true, displayName: "Sam" }, "s-approved");
    await settle();
    const approvedAck = await samApprovedConn.client.request({
      type: "coordination_ack",
      seenSeq: 2,
      onBehalfOfAgent: { agentId: "run-struct", name: "Codex Structural" },
    });
    expect(approvedAck.type).toBe("coordination_state");
    const agentAfterApprovedAck = await structConn.client.request({ type: "coordination_read" });
    expect(agentAfterApprovedAck.type).toBe("coordination_state");
    if (agentAfterApprovedAck.type === "coordination_state") {
      expect(agentAfterApprovedAck.view.lastSeenSeq).toBeGreaterThanOrEqual(2);
    }
    samApprovedConn.close();

    mainConn.close();
    mechConn1.close();
    mechConn2.close();
    structConn.close();
  });

  test("a private source is hidden from Main, a half-finished confirmation can be repeated, and a failed update is sent again without another edit", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const registry = host.registry;
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const bobAgent = agentActor("bob", "run-bob", "Bob Agent");

    // Seed a question on Main and a level on Main.
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r3-ma");
    await settle();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 3000 });
    mainAlice.client.submit({ type: "add_question", questions: [{ questionId: "q-r3", number: "Q-R3", text: "Confirm parapet height?", askOf: "Architecture", anchor: { elementIds: ["lvl-roof"] } }] });
    await settle();

    const secretBranch = await mainAlice.client.request({ type: "branch_create", name: "Secret Bid Option" });
    const bobBranch = await mainAlice.client.request({ type: "branch_create", name: "Bob Option" });
    expect(secretBranch.type).toBe("branch_saved");
    expect(bobBranch.type).toBe("branch_saved");
    if (secretBranch.type !== "branch_saved" || bobBranch.type !== "branch_saved") return;

    const secretServed = (await host.open(secretBranch.branch.modelId))!;
    const secretAlice = connect(secretServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r3-sa");
    await settle();
    secretAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 5678 });
    await settle();

    // Alice records a dependency on Main targeting the secret branch.
    const depOnMain = await mainAlice.client.request({
      type: "coordination_dependency_set",
      items: [{ kind: "element", targetLine: secretBranch.branch.branchId, elementIds: ["lvl-roof"], fields: ["elevationMm"], assumption: "Parapet matches roof" }],
    });
    expect(depOnMain.type).toBe("coordination_state");

    // Bob has read access ONLY to Main (NOT secretBranch); secret elevation 5678 and branch ID MUST NOT leak.
    const bobMainLineage: PrincipalLineage = {
      lineageId: "main",
      rights: new Map([[secretBranch.branch.branchId, new Set()], [bobBranch.branch.branchId, new Set(["read", "edit"])]]),
      rightsOf: (rows) => {
        const out = new Map<string, ReadonlySet<"read" | "edit" | "manage">>();
        for (const r of rows) {
          if (r.lineage.parent === null) out.set(r.lineage.id, new Set(["read"]));
          else if (r.lineage.id === bobBranch.branch.branchId) out.set(r.lineage.id, new Set(["read", "edit"]));
          else out.set(r.lineage.id, new Set());
        }
        return out;
      },
    };
    const bobMain = connect(host.main.hub, bobHuman, { actorId: "bob", canWrite: false, displayName: "Bob", lineage: bobMainLineage }, "r3-bm");
    await settle();
    const bobRead = await bobMain.client.request({ type: "coordination_read" });
    expect(bobRead.type).toBe("coordination_state");
    if (bobRead.type === "coordination_state") {
      const dep = bobRead.view.dependencies[0];
      expect(dep?.status).toBe("unverified");
      expect(dep?.sourceRedacted).toBe(true);
      expect(dep?.baseline).toBeUndefined();
      expect(dep?.targetLine).toBeUndefined();
      expect(dep?.baselineLine).toBeUndefined();
    }
    bobMain.close();

    // Main sets `ask_each_time`; Bob's branch-only agent (NO Main read access!) is STILL refused.
    mainAlice.client.submit({ type: "set_coordination_policy", routine: "ask_each_time", expected: "autonomous" });
    await settle();
    const bobServed = (await host.open(bobBranch.branch.modelId))!;
    const bobBranchOnlyLineage: PrincipalLineage = {
      lineageId: bobBranch.branch.branchId,
      rights: new Map([[bobBranch.branch.branchId, new Set(["read", "edit"])]]),
      rightsOf: (rows) => {
        const out = new Map<string, ReadonlySet<"read" | "edit" | "manage">>();
        for (const r of rows) {
          if (r.lineage.id === bobBranch.branch.branchId) out.set(r.lineage.id, new Set(["read", "edit"]));
          else out.set(r.lineage.id, new Set());
        }
        return out;
      },
    };
    const bobBranchAgent = connect(bobServed.hub, bobAgent, { actorId: bobAgent.id, canWrite: true, displayName: "Bob", lineage: bobBranchOnlyLineage }, "r3-bba");
    await settle();
    const refusedBranchOnly = await bobBranchAgent.client.request({
      type: "coordination_claim_set",
      claim: { title: "Should be blocked by Main ask_each_time" },
    });
    expect(refusedBranchOnly.type).toBe("request_refused");
    bobBranchAgent.close();

    // Restore autonomous policy, propose a decision for q-r3, answer q-r3 with the exact same answer text
    // (simulating an interrupted board write after question commit), and verify retry succeeds idempotently.
    mainAlice.client.submit({ type: "set_coordination_policy", routine: "autonomous", expected: "ask_each_time" });
    await settle();
    const prop = await mainAlice.client.request({
      type: "coordination_decision_propose",
      questionId: "q-r3",
      title: "Parapet height",
      decision: "Use 42 in. parapet",
      source: { kind: "meeting", title: "OAC #9" },
    });
    expect(prop.type).toBe("coordination_state");
    if (prop.type !== "coordination_state" || !prop.decision) return;
    // Simulate partial commit where the question already received the exact same answer text before board save completed:
    mainAlice.client.submit({
      type: "answer_question",
      questionId: asElementId("q-r3"),
      answer: "Use 42 in. parapet — Source: OAC #9",
      at: new Date().toISOString(),
    });
    await settle();
    const retryConfirm = await mainAlice.client.request({
      type: "coordination_decision_confirm",
      decisionId: prop.decision.id,
      outcome: "confirmed",
      expectedSeq: prop.decision.seq,
    });
    expect(retryConfirm.type).toBe("coordination_state");
    if (retryConfirm.type === "coordination_state") {
      expect(retryConfirm.decision?.status).toBe("confirmed");
      expect(retryConfirm.decision?.questionResolution).toBe("resolved");
    }

    // Transient coordination storage failure retries automatically via timer without another commit.
    const origChange = registry.changeCoordination.bind(registry);
    let failOnce = true;
    registry.changeCoordination = async (baseId, fn) => {
      if (failOnce) {
        failOnce = false;
        throw new Error("transient storage outage");
      }
      return origChange(baseId, fn);
    };
    secretAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 6123 });
    await new Promise((r) => setTimeout(r, 350));
    const afterRetry = await mainAlice.client.request({ type: "coordination_read" });
    expect(afterRetry.type).toBe("coordination_state");
    if (afterRetry.type === "coordination_state") {
      const seen6123 = afterRetry.view.relevantChanges.some((c) => c.event.deltas.some((d) => d.next === 6123));
      const depStatus = afterRetry.view.dependencies[0]?.status;
      expect(seen6123 || depStatus === "changed").toBe(true);
    }

    // Stale `expectedSourceRevision` review is refused cleanly when the source branch moved meanwhile.
    const depId = (await mainAlice.client.request({ type: "coordination_read" })) as Extract<import("../src").BranchServerMessage, { type: "coordination_state" }>;
    const existingDepId = depId.view.dependencies[0]?.id;
    if (existingDepId) {
      const staleReview = await mainAlice.client.request({
        type: "coordination_dependency_set",
        items: [{
          id: existingDepId,
          kind: "element",
          targetLine: secretBranch.branch.branchId,
          reviewFromLine: secretBranch.branch.branchId,
          expectedSourceRevision: 1,
          elementIds: ["lvl-roof"],
          fields: ["elevationMm"],
          assumption: "Stale review at rev 1",
        }],
      });
      expect(staleReview.type).toBe("request_refused");
    }

    secretAlice.close();
    mainAlice.close();
  });

  test("unrelated edits don't undo a review, an edited question can't be confirmed, and an empty replace is refused", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r5-ma");
    await settle();

    // Seed lvl-roof and an open question on Main
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 4500 });
    mainAlice.client.submit({
      type: "add_question",
      questions: [{ questionId: "q-r5", number: "Q-R5", text: "Original curb height question?", askOf: "Structural", anchor: { elementIds: ["lvl-roof"] } }],
    });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech R5" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct R5" });
    expect(mechB.type).toBe("branch_saved");
    expect(structB.type).toBe("branch_saved");
    if (mechB.type !== "branch_saved" || structB.type !== "branch_saved") return;

    const mechServed = (await host.open(mechB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r5-mech");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r5-struct");
    await settle();

    // Struct watches lvl-roof elevation
    const depSet = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r5", kind: "element", elementIds: ["lvl-roof"], fields: ["elevationMm"], assumption: "Roof at 4500 mm" }],
    });
    expect(depSet.type).toBe("coordination_state");

    // Mech raises Roof to 4800, then makes an UNRELATED commit adding lvl-penthouse.
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4800 });
    await settle();
    mechAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-penthouse"), name: "Penthouse", elevationMm: 8000 });
    await settle();

    const beforeReview = await structBob.client.request({ type: "coordination_read" });
    expect(beforeReview.type).toBe("coordination_state");
    if (beforeReview.type !== "coordination_state") return;
    const depBefore = beforeReview.view.dependencies.find((d) => d.id === "dep-r5");
    expect(depBefore?.status).toBe("changed");
    expect(depBefore?.liveBaseline?.["lvl-roof"]?.elevationMm).toBe(4800);

    // Another unrelated commit lands on Mech AFTER Bob opened the review form:
    mechAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-parapet"), name: "Parapet", elevationMm: 9000 });
    await settle();

    // Mark reviewed with frozen `expectedBaseline` SUCCEEDS despite unrelated commit.
    const reviewOk = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r5",
        kind: "element",
        reviewFromLine: depBefore?.liveSourceLine ?? mechB.branch.branchId,
        expectedBaseline: depBefore?.liveBaseline,
        expectedEventSeq: depBefore?.matchingEvents.at(-1)?.seq,
        elementIds: ["lvl-roof"],
        fields: ["elevationMm"],
        assumption: "Roof beams updated for 4800 mm",
      }],
    });
    expect(reviewOk.type).toBe("coordination_state");
    if (reviewOk.type === "coordination_state") {
      expect(reviewOk.view.dependencies.find((d) => d.id === "dep-r5")?.status).toBe("holds");
    }

    // Now Mech changes the WATCHED value (4800 -> 5200) -> submitting the stale `expectedBaseline` (4800) MUST BE REFUSED.
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 5200 });
    await settle();
    const reviewStale = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r5",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-roof": { elevationMm: 4800 } },
        elementIds: ["lvl-roof"],
        fields: ["elevationMm"],
        assumption: "Thought it was still 4800",
      }],
    });
    expect(reviewStale.type).toBe("request_refused");

    // `replace: true` with empty `items` is refused cleanly.
    const badReplace = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [],
      removeIds: ["dep-r5"],
      replace: true,
    });
    expect(badReplace.type).toBe("request_refused");

    // `reviewFromLine` on a quiet peer without `targetLine` loads `baselineLine` head -> `holds`.
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-quiet"), name: "Quiet Mezzanine", elevationMm: 2200 });
    await settle();
    const quietPeer = await mainAlice.client.request({ type: "branch_create", name: "Quiet Peer" });
    expect(quietPeer.type).toBe("branch_saved");
    if (quietPeer.type === "branch_saved") {
      const quietDep = await structBob.client.request({
        type: "coordination_dependency_set",
        items: [{ id: "dep-quiet-peer", kind: "element", reviewFromLine: quietPeer.branch.branchId, elementIds: ["lvl-quiet"], fields: ["elevationMm"], assumption: "Reviewed quiet peer" }],
      });
      expect(quietDep.type).toBe("coordination_state");
      if (quietDep.type === "coordination_state") {
        expect(quietDep.view.dependencies.find((d) => d.id === "dep-quiet-peer")?.status).toBe("holds");
      }
    }

    // Editing question text between proposal and confirmation refuses confirmation.
    const propQ = await mainAlice.client.request({
      type: "coordination_decision_propose",
      questionId: "q-r5",
      title: "Curb height",
      decision: "Use 18 in. curb",
      source: { kind: "meeting", title: "OAC #10" },
    });
    expect(propQ.type).toBe("coordination_state");
    if (propQ.type === "coordination_state" && propQ.decision) {
      mainAlice.client.submit({
        type: "edit_question",
        questionId: asElementId("q-r5"),
        text: "Completely different structural question?",
      });
      await settle();
      const refusedEditQ = await mainAlice.client.request({
        type: "coordination_decision_confirm",
        decisionId: propQ.decision.id,
        outcome: "confirmed",
        expectedSeq: propQ.decision.seq,
      });
      expect(refusedEditQ.type).toBe("request_refused");
      if (refusedEditQ.type === "request_refused") {
        expect(refusedEditQ.reason).toContain("text changed");
      }
    }

    mechAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("a batch of many edits is reported to later dependencies and to active claims", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r13-cap-main");
    await settle();

    const rtuDef = exampleRooftopUnit();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 4500 });
    for (let i = 0; i < 30; i += 1) {
      mainAlice.client.submit({ type: "create_level", levelId: asElementId(`lvl-b-${i}`), name: `Deck ${i}`, elevationMm: 3000 + i });
    }
    const extraInstanceDefs = Array.from({ length: 22 }, (_, i) => ({
      name: `k${String(i).padStart(2, "0")}`,
      label: `Param ${i}`,
      kind: "number" as const,
    }));
    for (let i = 0; i < 35; i += 1) {
      mainAlice.client.submit({
        type: "place_part",
        partId: asElementId(`rtu-${i}`),
        typeId: "pt-rtu-many",
        ...(i === 0
          ? {
              partType: {
                ...rtuDef,
                instanceParams: [...(rtuDef.instanceParams ?? []), ...extraInstanceDefs],
                typeValues: { ...rtuDef.typeValues, weight: 10800 },
              },
            }
          : {}),
        levelId: asElementId("lvl-roof"),
        discipline: "mechanical",
        position: { x: i * 1000, y: 0 },
        mark: `RTU-${i}`,
        values: {},
      });
    }
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech R13 Caps" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct R13 Caps" });
    if (mechB.type !== "branch_saved" || structB.type !== "branch_saved") return;
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r13-cap-mech");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r13-cap-struct");
    await settle();

    // Active Structural claim on Roof + exact-ID claim on `lvl-b-29` (past the 24-element display cap).
    await structBob.client.request({
      type: "coordination_claim_set",
      claim: { title: "Roof & Deck 29 Framing", scope: { disciplines: ["structure"], areas: ["Roof"], elementIds: ["lvl-b-29"] } },
    });

    // Single batch_edits containing 30 level updates + 1 RTU shared-type weight change (10,800 -> 12,400 lb) + 22 parameter edits on rtu-0.
    const twentyTwoParams: Record<string, number> = {};
    for (let i = 0; i < 22; i += 1) twentyTwoParams[`k${String(i).padStart(2, "0")}`] = 100 + i;
    mechAlice.client.submit({
      type: "batch_edits",
      commands: [
        ...Array.from({ length: 30 }, (_, i) => ({
          type: "update_level" as const,
          levelId: asElementId(`lvl-b-${i}`),
          elevationMm: 9000 + i,
        })),
        { type: "set_parameters" as const, id: asElementId("rtu-0"), scope: "type" as const, values: { weight: 12400 } },
        { type: "set_parameters" as const, id: asElementId("rtu-0"), scope: "instance" as const, values: twentyTwoParams },
      ],
    });
    await settle();

    // Active claim MUST receive BOTH the RTU weight change AND the `lvl-b-29` change (never dropped past 24).
    const claimRead = await structBob.client.request({ type: "coordination_read" });
    expect(claimRead.type).toBe("coordination_state");
    if (claimRead.type === "coordination_state") {
      expect(claimRead.view.relevantChanges.some((r) => r.event.deltas.some((d) => d.previous === 10800 && d.next === 12400))).toBe(true);
      expect(claimRead.view.relevantChanges.some((r) => r.event.elementId === "lvl-b-29")).toBe(true);
    }

    // Late untargeted dependencies registered AFTER the batch commit MUST detect:
    // - `lvl-b-28` (unclaimed, past 24th item in batch -> changed 3028 -> 9028)
    // - `rtu-34` (35th shared-type instance -> changed 10,800 -> 12,400 lb)
    // - `rtu-0` field `k20` (past 16th delta -> changed null -> 120)
    const lateDeps = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [
        { id: "dep-lvl-28", kind: "element", elementIds: ["lvl-b-28"], fields: ["elevationMm"], assumption: "Deck 28 at 3028" },
        { id: "dep-rtu-34", kind: "element", elementIds: ["rtu-34"], fields: ["weight"], assumption: "RTU-34 at 10,800 lb" },
        { id: "dep-k20", kind: "element", elementIds: ["rtu-0"], fields: ["k20"], assumption: "k20 unset" },
      ],
    });
    expect(lateDeps.type).toBe("coordination_state");
    if (lateDeps.type === "coordination_state") {
      expect(lateDeps.view.dependencies.find((d) => d.id === "dep-lvl-28")?.status).toBe("changed");
      expect(lateDeps.view.dependencies.find((d) => d.id === "dep-rtu-34")?.status).toBe("changed");
      expect(lateDeps.view.dependencies.find((d) => d.id === "dep-k20")?.status).toBe("changed");
    }

    mechAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("a long question confirms whole, and access lost during a request hides that branch from the reply", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const alice: Actor = { id: "alice", name: "Alice", kind: "human" };
    const main = connect(host.main.hub, alice, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "long-main");
    await settle();
    main.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 4500 });
    main.client.submit({ type: "add_question", questions: [{ questionId: "q-long", number: "Q-1", text: `How is the curb insulated? ${"A".repeat(700)}`, askOf: "Structural", anchor: { elementIds: ["lvl-roof"] } }] });
    await settle();
    const proposed = await main.client.request({ type: "coordination_decision_propose", questionId: "q-long", title: "Curb", decision: "Use an 18 in. insulated curb", source: { kind: "meeting", title: "Coordination meeting 12" } });
    if (proposed.type !== "coordination_state" || !proposed.decision) throw new Error("proposal refused");
    const confirmed = await main.client.request({ type: "coordination_decision_confirm", decisionId: proposed.decision.id, outcome: "confirmed", expectedSeq: proposed.decision.seq });
    expect(confirmed).toMatchObject({ type: "coordination_state", decision: { status: "confirmed", questionResolution: "resolved" } });

    const mech = await main.client.request({ type: "branch_create", name: "Mechanical" });
    const struct = await main.client.request({ type: "branch_create", name: "Structural" });
    if (mech.type !== "branch_saved" || struct.type !== "branch_saved") throw new Error("branch refused");
    const mechServed = await host.open(mech.branch.modelId);
    const structServed = await host.open(struct.branch.modelId);
    if (!mechServed || !structServed) throw new Error("branch isn't served");
    const claim = { title: "Roof framing", scope: { disciplines: ["structure"], areas: ["Roof"] } };
    const mechAlice = connect(mechServed.hub, alice, { actorId: "alice", canWrite: true, displayName: "Alice" }, "long-mech");
    await settle();
    await mechAlice.client.request({ type: "coordination_claim_set", claim });

    let checks = 0;
    const lineage: PrincipalLineage = {
      lineageId: struct.branch.branchId,
      rights: new Map([[struct.branch.branchId, new Set(["read", "edit"])]]),
      rightsOf: (rows) => {
        checks += 1;
        const mechOpen = checks < 3;
        return new Map(rows.map((row) => [row.lineage.id, new Set<"read" | "edit" | "manage">(row.lineage.id === struct.branch.branchId ? ["read", "edit"] : row.lineage.id === mech.branch.branchId && mechOpen ? ["read"] : [])]));
      },
    };
    const bob = connect(structServed.hub, { id: "bob", name: "Bob", kind: "human" }, { actorId: "bob", canWrite: true, displayName: "Bob", lineage }, "long-bob");
    await settle();
    const reply = await bob.client.request({ type: "coordination_claim_set", claim });
    expect(checks).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(reply)).not.toContain(mech.branch.branchId);
    for (const peer of [bob, mechAlice, main]) peer.close();
  });

  test("a damaged reply from the server is refused at once", async () => {
    let requestId = "";
    const client = new SyncClient(
      { send: (raw) => { const sent: unknown = JSON.parse(raw); if (sent && typeof sent === "object" && Reflect.get(sent, "type") === "coordination_read") requestId = String(Reflect.get(sent, "requestId")); }, close: () => {} },
      { id: "bob", name: "Bob", kind: "human" },
      {},
      60_000,
      { clientSessionId: "damaged", meter: null, modelId: MODEL },
    );
    client.opened();
    client.receive(JSON.stringify({ type: "welcome", model: empty(MODEL), protocol: { version: 2, features: [BRANCHES_COORDINATION_FEATURE] }, canWrite: true }));
    const asked = client.request({ type: "coordination_read" });
    client.receive(JSON.stringify({ type: "coordination_state", requestId, policy: { routine: "autonomous" }, view: { note: "broken" } }));
    await expect(asked).rejects.toThrow(/malformed coordination snapshot/i);
  });
});
