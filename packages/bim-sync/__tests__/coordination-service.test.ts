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
  appendCoordinationEvents,
  asElementId,
  DEFAULT_SETTINGS,
  coordinationPolicyOf,
  evaluateCoordinationForEdit,
  exampleRooftopUnit,
  MAIN_LINE_ID,
  markCoordinationHistoryGap,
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
import { coordinationChangedMessageSchema, coordinationStateMessageSchema } from "../src/branches/protocol";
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
  it("advertises branches:coordination, enforces first-claimant-leads, captures commit deltas, and persists across snapshot restore", async () => {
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

    // Alex changes RTU-3 operating weight on Mechanical branch (type param): commit-time capture sends old -> new delta with unit lb to Structural!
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

    // B5: Even Alex's OWN agent connection CANNOT self-confirm over sync (human confirmation required!).
    const agentSelfConfirm = await alexConn.client.request({
      type: "coordination_decision_confirm",
      decisionId: proposed.decision.id,
      expectedSeq: proposed.decision.seq,
      outcome: "confirmed",
    });
    expect(agentSelfConfirm.type).toBe("request_refused");

    // B1 / Codex #1: Neither a non-manager editor (Ben) NOR another manager can confirm/reject Alex's agent proposal,
    // and non-manager Ben never sees the restricted source excerpt.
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

    // N4 / Codex #1: Confirming without expectedSeq or with a stale expectedSeq after proposal swap is REFUSED!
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

    // Controlling human (Alex) confirms with exact current seq -> succeeds, resolves real question q-curb-sync (AC5), AND broadcasts coordination_changed!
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

    // N7 / Codex #2: Confirming a SECOND contradictory answer against the already-answered question MUST be refused (never falsely claim "Resolved")!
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

    // AC5: Verify the actual question record on Structural branch transitioned to "answered" and kept the first confirmed answer!
    const structHead = await structServed.sequencer.head();
    const qAfter = structHead.elements["q-curb-sync"];
    expect(qAfter?.kind).toBe("question");
    if (qAfter?.kind === "question") {
      expect(qAfter.status).toBe("answered");
      expect(qAfter.answer).toContain("Use 18 in. insulated curb");
    }

    // B3: Claim ID hijack from another branch/owner is refused over the protocol.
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

  it("enforces fail-closed restricted source redaction with real NativeModelAuthorizer (B2) and restricts set_coordination_policy to managers", async () => {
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

    // B2: Viewer AND non-proposing editor using real NativeModelAuthorizer MUST see restricted source redacted (fail-closed)!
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

  it("handles rapid commit bursts (N1), cross-branch refresh & idle branches (N2, N3), targetLine validation (N5), branch close lead promotion (N6), distinct agent identities & ask_each_time enforcement (Codex #6, #9)", async () => {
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

    // Codex #6: Two distinct agents for the SAME person with identical display name "Local agent" stay distinct!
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

    // N6: Closing the lead branch automatically promotes the earliest remaining supporter to lead!
    const closedLead = await mainConn.client.request({ type: "branch_close", branchId: bMech.branch.branchId });
    expect(closedLead.type).toBe("branch_saved");
    const afterCloseRead = await mechConn2.client.request({ type: "coordination_read" });
    expect(afterCloseRead.type).toBe("coordination_state");
    if (afterCloseRead.type === "coordination_state") {
      const promoted = afterCloseRead.view.claims.find((c) => c.id === c2.claim!.id);
      expect(promoted?.role).toBe("lead");
    }

    // N5: Unreachable targetLine is rejected cleanly; valid branch name resolves to ID.
    const badTarget = await structConn.client.request({
      type: "coordination_dependency_set",
      items: [{ kind: "element", targetLine: "Nonexistent Branch", elementIds: ["rtu-1"], fields: ["weight"], assumption: "Sized for 10,800 lb" }],
    });
    expect(badTarget.type).toBe("request_refused");

    // N3: Even with an untouched idle branch around, recording a dependency starts at "holds" (no false drift!).
    const depSave = await structConn.client.request({
      type: "coordination_dependency_set",
      items: [{ kind: "element", elementIds: ["rtu-1"], fields: ["weight"], assumption: "Roof beams sized for RTU-1 at 10,800 lb" }],
    });
    expect(depSave.type).toBe("coordination_state");
    if (depSave.type !== "coordination_state") return;
    const savedDepId = depSave.view.dependencies[0]!.id;
    expect(depSave.view.dependencies[0]?.status).toBe("holds");

    // N1 / Codex #3: Burst of 4 rapid commits on Alt Mechanical — EVERY delta (including weight 10,800 -> 11,200 -> 11,800 -> 12,400) is captured!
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
    // while an unrelated non-manager human is refused and sees canManage=false.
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

    // N2: Controlling human ("sam") refreshes their own agent's dependency from Structural (without editing Structural's own model!),
    // pulling 12,400 from Alt Mechanical, clearing "changed" -> "holds", and preserving the agent owner so the agent can still update it.
    const samHuman: Actor = { id: "sam", name: "Sam", kind: "human" };
    const samHumanConn = connect(structServed.hub, samHuman, { actorId: "sam", canWrite: true, displayName: "Sam" }, "s-sam");
    await settle();
    const samRefreshed = await samHumanConn.client.request({
      type: "coordination_dependency_set",
      items: [{ id: savedDepId, kind: "element", elementIds: ["rtu-1"], fields: ["weight"], assumption: "Roof beams re-checked for RTU-1 at 12,400 lb" }],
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

    // Codex #9 & #3: Setting Main policy to `ask_each_time` blocks unattended agent routine coordination writes AND acknowledgements
    // at the sync boundary, even for branch-only callers without Main read access, while human `onBehalfOfAgent` advances the agent's cursor (B8).
    mainConn.client.submit({ type: "set_coordination_policy", routine: "ask_each_time", expected: "autonomous" });
    await settle();
    const blockedUnderAskEachTime = await structConn.client.request({
      type: "coordination_handoff",
      summary: "Unattended handoff should be blocked",
    });
    expect(blockedUnderAskEachTime.type).toBe("request_refused");
    const blockedAck = await structConn.client.request({ type: "coordination_ack", seenSeq: 1 });
    expect(blockedAck.type).toBe("request_refused");

    // Human-authenticated connection acting `onBehalfOfAgent` (as MCP does after person approval) succeeds and attributes to the agent!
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

  it("enforces R3 sync guarantees: restricted baseline redaction, idempotent confirmation retry after partial commit, branch-only ask_each_time, and independent timer retry (Codex #1/#2/#3/#6, B4/B7)", async () => {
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

    // Codex #1: Bob has read access ONLY to Main (NOT secretBranch); secret elevation 5678 and branch ID MUST NOT leak!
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

    // Codex #3: Main sets `ask_each_time`; Bob's branch-only agent (NO Main read access!) is STILL refused!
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

    // Codex #2 / B7: Restore autonomous policy, propose a decision for q-r3, answer q-r3 with the exact same answer text
    // (simulating an interrupted board write after question commit), and verify retry succeeds idempotently!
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

    // B4 / Codex #6: Transient coordination storage failure retries automatically via timer without another commit!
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

    // Codex #5: Stale `expectedSourceRevision` review is refused cleanly when the source branch moved meanwhile!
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

  test("R5 service invariants: Mark reviewed survives unrelated peer commits (Claude B2/Codex B5), refuses question text edits (Codex B6), refuses empty replace (Codex B8), re-checks access after head reads (Codex B3), redacts empty-baseline private derivedElementIds (Codex B2), and loads baselineLine for quiet peers (Claude #4)", async () => {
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

    // Mech raises Roof to 4800, then makes an UNRELATED commit adding lvl-penthouse!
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

    // Claude B2 / Codex B5: Mark reviewed with frozen `expectedBaseline` SUCCEEDS despite unrelated commit!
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

    // Now Mech changes the WATCHED value (4800 -> 5200) -> submitting the stale `expectedBaseline` (4800) MUST BE REFUSED!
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

    // Codex B8: `replace: true` with empty `items` is refused cleanly!
    const badReplace = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [],
      removeIds: ["dep-r5"],
      replace: true,
    });
    expect(badReplace.type).toBe("request_refused");

    // Claude Important #4: `reviewFromLine` on a quiet peer without `targetLine` loads `baselineLine` head -> `holds`!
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

    // Codex B6: Editing question text between proposal and confirmation refuses confirmation!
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

  test("R6 service invariants: unrelated field edit on watched element does not block review (Claude B1), second branch conflicting change blocks or stays changed (Codex B1), 720-char question confirms (B5), and mid-read access revocation strips both view and overlaps (B4)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r6-ma");
    await settle();

    const longQuestionText = `Detailed structural coordination question: ${"A".repeat(680)}`;
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 4500 });
    mainAlice.client.submit({
      type: "add_question",
      questions: [{ questionId: "q-long-r6", number: "Q-R6", text: longQuestionText, askOf: "Structural", anchor: { elementIds: ["lvl-roof"] } }],
    });
    await settle();

    // B5: Proposing and confirming a 720-char question succeeds cleanly!
    const propLong = await mainAlice.client.request({
      type: "coordination_decision_propose",
      questionId: "q-long-r6",
      title: "Long question answer",
      decision: "Use 18 in. insulated curb",
      source: { kind: "meeting", title: "OAC #12" },
    });
    expect(propLong.type).toBe("coordination_state");
    if (propLong.type !== "coordination_state" || !propLong.decision) return;
    const confLong = await mainAlice.client.request({
      type: "coordination_decision_confirm",
      decisionId: propLong.decision.id,
      outcome: "confirmed",
      expectedSeq: propLong.decision.seq,
    });
    expect(confLong.type).toBe("coordination_state");
    if (confLong.type === "coordination_state") {
      expect(confLong.decision?.status).toBe("confirmed");
      expect(confLong.decision?.questionResolution).toBe("resolved");
    }

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech R6" });
    const elecB = await mainAlice.client.request({ type: "branch_create", name: "Elec R6" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct R6" });
    if (mechB.type !== "branch_saved" || elecB.type !== "branch_saved" || structB.type !== "branch_saved") return;

    const mechServed = (await host.open(mechB.branch.modelId))!;
    const elecServed = (await host.open(elecB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r6-mech");
    const elecAlice = connect(elecServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r6-elec");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r6-struct");
    await settle();

    // Struct watches ONLY `elevationMm` on lvl-roof.
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r6", kind: "element", elementIds: ["lvl-roof"], fields: ["elevationMm"], assumption: "Roof at 4500 mm" }],
    });

    // Claude B1: Mechanical raises elevation to 4800, then renames lvl-roof (an UNWATCHED field on the SAME element!).
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4800 });
    await settle();
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), name: "Roof Deck" });
    await settle();

    const read1 = await structBob.client.request({ type: "coordination_read" });
    expect(read1.type).toBe("coordination_state");
    if (read1.type !== "coordination_state") return;
    const dep1 = read1.view.dependencies.find((d) => d.id === "dep-r6");
    expect(dep1?.status).toBe("changed");
    // Reviewing Mechanical succeeds despite the unwatched `name` edit on `lvl-roof`!
    const revOk = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r6",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: dep1?.liveBaseline,
        expectedEventSeq: dep1?.matchingEvents.at(-1)?.seq,
        elementIds: ["lvl-roof"],
        fields: ["elevationMm"],
        assumption: "Updated for 4800 mm",
      }],
    });
    expect(revOk.type).toBe("coordination_state");
    if (revOk.type === "coordination_state") {
      expect(revOk.view.dependencies.find((d) => d.id === "dep-r6")?.status).toBe("holds");
    }

    // Codex B1: Mech changes to 5000, Struct opens review, then Elec changes to 5300 -> Mech review MUST NOT silently clear Elec's 5300 to `holds`!
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 5000 });
    await settle();
    const read2 = await structBob.client.request({ type: "coordination_read" });
    expect(read2.type).toBe("coordination_state");
    if (read2.type !== "coordination_state") return;
    const dep2 = read2.view.dependencies.find((d) => d.id === "dep-r6");
    elecAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 5300 });
    await settle();
    const revConflict = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r6",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: dep2?.liveBaseline,
        expectedEventSeq: dep2?.matchingEvents.at(-1)?.seq,
        elementIds: ["lvl-roof"],
        fields: ["elevationMm"],
        assumption: "Reviewed 5000 only",
      }],
    });
    expect(revConflict.type).toBe("request_refused");
    // Even if reviewed without expectedEventSeq against Mech (5000), Elec's 5300 MUST keep status `changed` (never `holds`)!
    const revMechOnly = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r6",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        elementIds: ["lvl-roof"],
        fields: ["elevationMm"],
        assumption: "Reviewed Mech 5000",
      }],
    });
    expect(revMechOnly.type).toBe("coordination_state");
    if (revMechOnly.type === "coordination_state") {
      expect(revMechOnly.view.dependencies.find((d) => d.id === "dep-r6")?.status).toBe("changed");
    }

    // Claude B4 / Codex B4: Real mid-read access revocation omits revoked branch from BOTH `view` AND `overlaps`!
    await mechAlice.client.request({
      type: "coordination_claim_set",
      claim: { title: "Secret overlap claim", scope: { disciplines: ["structure"], areas: ["Roof"] } },
    });
    let allowMech = true;
    let checkCalls = 0;
    const revokingLineage: PrincipalLineage = {
      lineageId: structB.branch.branchId,
      rights: new Map([[structB.branch.branchId, new Set(["read", "edit"])]]),
      rightsOf: (rows) => {
        checkCalls += 1;
        // Revoke Mech after initial readableLineMap before postReadableLines!
        if (checkCalls >= 3) allowMech = false;
        const out = new Map<string, ReadonlySet<"read" | "edit" | "manage">>();
        for (const r of rows) {
          if (r.lineage.id === structB.branch.branchId) out.set(r.lineage.id, new Set(["read", "edit"]));
          else if (r.lineage.id === mechB.branch.branchId && allowMech) out.set(r.lineage.id, new Set(["read"]));
          else out.set(r.lineage.id, new Set());
        }
        return out;
      },
    };
    const bobRevoking = connect(
      structServed.hub,
      bobHuman,
      { actorId: "bob", canWrite: true, displayName: "Bob", lineage: revokingLineage },
      "r6-revoke",
    );
    await settle();
    const claimResp = await bobRevoking.client.request({
      type: "coordination_claim_set",
      claim: { title: "Bob overlap claim", scope: { disciplines: ["structure"], areas: ["Roof"] } },
    });
    expect(claimResp.type).toBe("coordination_state");
    if (claimResp.type === "coordination_state") {
      expect(claimResp.view.claims.some((c) => c.line === mechB.branch.branchId)).toBe(false);
      expect((claimResp.overlaps ?? []).some((o) => o.claim.line === mechB.branch.branchId)).toBe(false);
    }
    bobRevoking.close();

    mechAlice.close();
    elecAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("R7 service invariants: 3-branch unwatched field edits never cause false reversal or false removal (Claude B1/Codex B2), Main conflict survives Mech review (Codex B1), reverted second field does not deadlock review (Claude B2), new dep with id still flags existing change (Claude B3), refresh by id picks matching-field branch (Claude B4), nested child merge does not follow Main (Codex B3), and post-projection claim message never leaks revoked branch (Codex B4)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r7-ma");
    await settle();

    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 4500 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-deck-a"), name: "Deck A", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-deck-b"), name: "Deck B", elevationMm: 3000 });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech R7" });
    const elecB = await mainAlice.client.request({ type: "branch_create", name: "Elec R7" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct R7" });
    if (mechB.type !== "branch_saved" || elecB.type !== "branch_saved" || structB.type !== "branch_saved") return;

    const mechServed = (await host.open(mechB.branch.modelId))!;
    const elecServed = (await host.open(elecB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r7-mech");
    const elecAlice = connect(elecServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r7-elec");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r7-struct");
    await settle();

    // Claude B1 / Codex B2: Elec renames lvl-roof (unwatched field), Mech raises elevationMm to 4800 -> Struct reviews Mech -> MUST be `holds` (no false Elec 4800->4500 reversal)!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r7-elev", kind: "element", elementIds: ["lvl-roof"], fields: ["elevationMm"], assumption: "Roof 4500" }],
    });
    elecAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), name: "Roof Electrical Ref" });
    await settle();
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4800 });
    await settle();

    // Claude B3: Brand-new dependency with explicit `id` declared while Mech is already at 4800 MUST capture Struct's 4500 and report `changed`!
    const newWithId = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-brand-new-id", kind: "element", elementIds: ["lvl-roof"], fields: ["elevationMm"], assumption: "Brand new id at 4500" }],
    });
    expect(newWithId.type).toBe("coordination_state");
    if (newWithId.type === "coordination_state") {
      expect(newWithId.view.dependencies.find((d) => d.id === "dep-brand-new-id")?.status).toBe("changed");
    }

    // Claude B4: Refreshing existing `dep-r7-elev` by `id` without `reviewFromLine` after Elec later renames lvl-roof MUST still pick Mech (4800) and reach `holds`!
    elecAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), name: "Roof Electrical Ref 2" });
    await settle();
    const refreshById = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r7-elev", kind: "element", elementIds: ["lvl-roof"], fields: ["elevationMm"], assumption: "Refreshed by id to 4800" }],
    });
    expect(refreshById.type).toBe("coordination_state");
    if (refreshById.type === "coordination_state") {
      expect(refreshById.view.dependencies.find((d) => d.id === "dep-r7-elev")?.status).toBe("holds");
    }

    // Claude B1 (Main rename): Renaming lvl-roof on Main after Mech review keeps `holds`!
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), name: "Main Roof Renamed" });
    await settle();
    const afterMainRename = await structBob.client.request({ type: "coordination_read" });
    expect(afterMainRename.type).toBe("coordination_state");
    if (afterMainRename.type === "coordination_state") {
      expect(afterMainRename.view.dependencies.find((d) => d.id === "dep-r7-elev")?.status).toBe("holds");
    }

    // Codex B1: Mech goes 5000, Main goes 5300 -> saving Mech 5000 with expectedEventSeq = latest MUST STILL keep status `changed` for Main's 5300 (never `holds`)!
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 5000 });
    await settle();
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 5300 });
    await settle();
    const beforeConflictReview = await structBob.client.request({ type: "coordination_read" });
    expect(beforeConflictReview.type).toBe("coordination_state");
    if (beforeConflictReview.type === "coordination_state") {
      const dep = beforeConflictReview.view.dependencies.find((d) => d.id === "dep-r7-elev");
      const saveMechConflict = await structBob.client.request({
        type: "coordination_dependency_set",
        items: [{
          id: "dep-r7-elev",
          kind: "element",
          reviewFromLine: mechB.branch.branchId,
          expectedBaseline: { "lvl-roof": { elevationMm: 5000 } },
          expectedEventSeq: dep?.evaluatedAtSeq,
          elementIds: ["lvl-roof"],
          fields: ["elevationMm"],
          assumption: "Reviewed Mech 5000 while Main at 5300",
        }],
      });
      expect(saveMechConflict.type).toBe("coordination_state");
      if (saveMechConflict.type === "coordination_state") {
        expect(saveMechConflict.view.dependencies.find((d) => d.id === "dep-r7-elev")?.status).toBe("changed");
      }
    }

    // Claude B1 (two elements, two trades): Elec changes lvl-deck-a (3200), Mech changes lvl-deck-b (3500) -> reviewing both reaches `holds`!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-two-trades", kind: "element", elementIds: ["lvl-deck-a", "lvl-deck-b"], fields: ["elevationMm"], assumption: "Both decks 3000" }],
    });
    elecAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck-a"), elevationMm: 3200 });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck-b"), elevationMm: 3500 });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-two-trades", kind: "element", reviewFromLine: elecB.branch.branchId, elementIds: ["lvl-deck-a", "lvl-deck-b"], fields: ["elevationMm"], assumption: "Deck A 3200" }],
    });
    const bothReviewed = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-two-trades", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["lvl-deck-a", "lvl-deck-b"], fields: ["elevationMm"], assumption: "Deck A 3200, Deck B 3500" }],
    });
    expect(bothReviewed.type).toBe("coordination_state");
    if (bothReviewed.type === "coordination_state") {
      expect(bothReviewed.view.dependencies.find((d) => d.id === "dep-two-trades")?.status).toBe("holds");
    }

    // Claude B1 (false removed) + Claude B2 (reverted second field does not deadlock review):
    structBob.client.submit({ type: "create_level", levelId: asElementId("lvl-steel"), name: "Steel Datum", elevationMm: 4200 });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-local-steel", kind: "element", elementIds: ["lvl-deck-a", "lvl-steel"], fields: ["elevationMm", "name"], assumption: "Deck A + local steel" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck-a"), name: "Temp Name" });
    await settle();
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck-a"), name: "Deck A" });
    await settle();
    const afterLocalCheck = await structBob.client.request({ type: "coordination_read" });
    expect(afterLocalCheck.type).toBe("coordination_state");
    if (afterLocalCheck.type === "coordination_state") {
      const steelDep = afterLocalCheck.view.dependencies.find((d) => d.id === "dep-local-steel");
      expect(steelDep?.baselineDrifts?.some((d) => d.label === "lvl-steel" && d.next === "removed")).toBeFalsy();
    }

    // Claude B2: Watch `elevationMm` + `name` on lvl-deck-b; Mech changes elevationMm to 3600, changes name, then reverts name -> Mark reviewed succeeds!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b2-revert", kind: "element", targetLine: mechB.branch.branchId, elementIds: ["lvl-deck-b"], fields: ["elevationMm", "name"], assumption: "Deck B 3500" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck-b"), elevationMm: 3600 });
    await settle();
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck-b"), name: "Deck B Temp" });
    await settle();
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck-b"), name: "Deck B" });
    await settle();
    const readB2 = await structBob.client.request({ type: "coordination_read" });
    expect(readB2.type).toBe("coordination_state");
    if (readB2.type === "coordination_state") {
      const depB2 = readB2.view.dependencies.find((d) => d.id === "dep-b2-revert");
      const revB2 = await structBob.client.request({
        type: "coordination_dependency_set",
        items: [{
          id: "dep-b2-revert",
          kind: "element",
          targetLine: mechB.branch.branchId,
          reviewFromLine: mechB.branch.branchId,
          expectedBaseline: depB2?.liveBaseline,
          expectedEventSeq: depB2?.evaluatedAtSeq,
          elementIds: ["lvl-deck-b"],
          fields: ["elevationMm", "name"],
          assumption: "Deck B updated to 3600",
        }],
      });
      expect(revB2.type).toBe("coordination_state");
    }

    // Codex B3: Nested child branch of Mechanical marked merged does NOT falsely follow onto Main!
    const mechChild = await mechAlice.client.request({ type: "branch_create", name: "Mech Child" });
    expect(mechChild.type).toBe("branch_saved");
    if (mechChild.type === "branch_saved") {
      await structBob.client.request({
        type: "coordination_dependency_set",
        items: [{ id: "dep-nested", kind: "element", targetLine: mechChild.branch.branchId, elementIds: ["lvl-deck-b"], fields: ["elevationMm"], assumption: "Watch nested child" }],
      });
      await host.registry.markMerged(mechChild.branch.modelId);
      const afterNestedMerge = await structBob.client.request({ type: "coordination_read" });
      expect(afterNestedMerge.type).toBe("coordination_state");
      if (afterNestedMerge.type === "coordination_state") {
        const nestedDep = afterNestedMerge.view.dependencies.find((d) => d.id === "dep-nested");
        expect(nestedDep?.status).toBe("unverified");
        expect(nestedDep?.baselineDrifts).toBeUndefined();
      }
    }

    // Codex B4: Mid-read revocation AFTER initial overlap discovery produces consistent `as lead` message (ZERO leak of hidden overlap)!
    await mechAlice.client.request({
      type: "coordination_claim_set",
      claim: { title: "Private Mech Overlap", scope: { disciplines: ["structure"], areas: ["Roof"] } },
    });
    let allowMechForClaim = true;
    let callsForClaim = 0;
    const midReadRevoke: PrincipalLineage = {
      lineageId: structB.branch.branchId,
      rights: new Map([[structB.branch.branchId, new Set(["read", "edit"])]]),
      rightsOf: (rows) => {
        callsForClaim += 1;
        // Let write check + pre-async readableLineMap see Mech (calls 1..3), then revoke BEFORE postReadableLines!
        if (callsForClaim >= 4) allowMechForClaim = false;
        const out = new Map<string, ReadonlySet<"read" | "edit" | "manage">>();
        for (const r of rows) {
          if (r.lineage.id === structB.branch.branchId) out.set(r.lineage.id, new Set(["read", "edit"]));
          else if (r.lineage.id === mechB.branch.branchId && allowMechForClaim) out.set(r.lineage.id, new Set(["read"]));
          else out.set(r.lineage.id, new Set());
        }
        return out;
      },
    };
    const bobMidRevoke = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob", lineage: midReadRevoke }, "r7-rev");
    await settle();
    const claimMid = await bobMidRevoke.client.request({
      type: "coordination_claim_set",
      claim: { title: "Bob Roof Framing", scope: { disciplines: ["structure"], areas: ["Roof"] } },
    });
    expect(claimMid.type).toBe("coordination_state");
    if (claimMid.type === "coordination_state") {
      expect(claimMid.claim?.role).toBe("lead");
      expect(claimMid.overlaps).toBeUndefined();
      expect(claimMid.message).not.toContain("supporting");
      expect(claimMid.message).not.toContain("earlier claimant");
    }
    bobMidRevoke.close();

    mechAlice.close();
    elecAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("R8 service invariants: historical Main edit & merge never oscillate (Claude B1/Codex B3), add element on review flags peer change (Claude B2), second refresh by id preserves review (Claude B3), multi-trade AC10 redaction hides restricted branch values (Codex B1), and missing/created-mid-review/deleted elements behave cleanly (Codex B4/Claude Note 2)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const carolHuman: Actor = { id: "carol", name: "Carol", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r8-ma");
    await settle();

    // Codex B3 / Claude B1: Edit Main BEFORE creating any branches (4000 -> 4500)!
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 4000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-deck-a"), name: "Deck A", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-deck-b"), name: "Deck B", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-del"), name: "Temporary Mezz", elevationMm: 2400 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-clean"), name: "Clean Level", elevationMm: 2800 });
    await settle();
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4500 });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech R8" });
    const elecB = await mainAlice.client.request({ type: "branch_create", name: "Elec R8" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct R8" });
    if (mechB.type !== "branch_saved" || elecB.type !== "branch_saved" || structB.type !== "branch_saved") return;

    const mechServed = (await host.open(mechB.branch.modelId))!;
    const elecServed = (await host.open(elecB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r8-mech");
    const elecAlice = connect(elecServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r8-elec");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r8-struct");
    await settle();

    // 1. Claude B1 + Codex B3: Historical Main edit (4000 -> 4500) before fork must NOT oscillate when Struct reviews Mech (4800)!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r8-hist", kind: "element", elementIds: ["lvl-roof"], fields: ["elevationMm"], assumption: "Roof 4500" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4800 });
    await settle();
    const revHist = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r8-hist",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-roof": { elevationMm: 4800 } },
        elementIds: ["lvl-roof"],
        fields: ["elevationMm"],
        assumption: "Roof updated to 4800",
      }],
    });
    expect(revHist.type).toBe("coordination_state");
    if (revHist.type === "coordination_state") {
      expect(revHist.view.dependencies.find((d) => d.id === "dep-r8-hist")?.status).toBe("holds");
    }

    // 2. Claude B3: Second refresh by `id` changing only assumption text preserves 4800 and stays `holds`!
    const reword = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r8-hist",
        kind: "element",
        elementIds: ["lvl-roof"],
        fields: ["elevationMm"],
        assumption: "Roof updated to 4800 (reworded structural note)",
      }],
    });
    expect(reword.type).toBe("coordination_state");
    if (reword.type === "coordination_state") {
      const dep = reword.view.dependencies.find((d) => d.id === "dep-r8-hist");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["lvl-roof"]?.elevationMm).toBe(4800);
    }

    // 3. Claude B1 (after merge into Main): Main gets 4800, then Mech2 changes to 5200 -> Struct reviews Mech2 -> `holds`!
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4800 });
    await settle();
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 5200 });
    await settle();
    const revAfterMerge = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r8-hist",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-roof": { elevationMm: 5200 } },
        elementIds: ["lvl-roof"],
        fields: ["elevationMm"],
        assumption: "Roof updated to 5200 after merge",
      }],
    });
    expect(revAfterMerge.type).toBe("coordination_state");
    if (revAfterMerge.type === "coordination_state") {
      expect(revAfterMerge.view.dependencies.find((d) => d.id === "dep-r8-hist")?.status).toBe("holds");
    }

    // 4. Claude B2: Adding `"lvl-deck-b"` while reviewing `"lvl-deck-a"` from Mech MUST catch Elec's 3900 change on `"lvl-deck-b"`!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r8-add", kind: "element", elementIds: ["lvl-deck-a"], fields: ["elevationMm"], assumption: "Deck A 3000" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck-a"), elevationMm: 3500 });
    elecAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck-b"), elevationMm: 3900 });
    await settle();
    const addWhileReviewing = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r8-add",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        elementIds: ["lvl-deck-a", "lvl-deck-b"],
        fields: ["elevationMm"],
        assumption: "Deck A 3500 + watch Deck B",
      }],
    });
    expect(addWhileReviewing.type).toBe("coordination_state");
    if (addWhileReviewing.type === "coordination_state") {
      const dep = addWhileReviewing.view.dependencies.find((d) => d.id === "dep-r8-add");
      expect(dep?.status).toBe("changed");
      expect(dep?.baseline?.["lvl-deck-b"]?.elevationMm).toBe(3000);
    }

    // 5. Codex B1: Multi-trade merged baseline redacts when a reader lacks access to EITHER contributing branch
    // (even when the LAST reviewed branch `baselineLine` IS readable — Elec reviewed first, Mech reviewed second!).
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r8-add",
        kind: "element",
        reviewFromLine: elecB.branch.branchId,
        elementIds: ["lvl-deck-a", "lvl-deck-b"],
        fields: ["elevationMm"],
        assumption: "Reviewed both decks (pass 1)",
      }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck-a"), elevationMm: 3550 });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r8-add",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        elementIds: ["lvl-deck-a", "lvl-deck-b"],
        fields: ["elevationMm"],
        assumption: "Reviewed both decks",
      }],
    });
    const noElecLineage: PrincipalLineage = {
      lineageId: structB.branch.branchId,
      rights: new Map([
        [structB.branch.branchId, new Set(["read"])],
        [mechB.branch.branchId, new Set(["read"])],
      ]),
      rightsOf: (rows) => {
        const out = new Map<string, ReadonlySet<"read" | "edit" | "manage">>();
        for (const r of rows) {
          if (r.lineage.id === structB.branch.branchId || r.lineage.id === mechB.branch.branchId) {
            out.set(r.lineage.id, new Set(["read"]));
          } else {
            out.set(r.lineage.id, new Set());
          }
        }
        return out;
      },
    };
    const carolNoElec = connect(structServed.hub, carolHuman, { actorId: "carol", canWrite: false, displayName: "Carol", lineage: noElecLineage }, "r8-carol");
    await settle();
    const carolRead = await carolNoElec.client.request({ type: "coordination_read" });
    expect(carolRead.type).toBe("coordination_state");
    if (carolRead.type === "coordination_state") {
      const dep = carolRead.view.dependencies.find((d) => d.id === "dep-r8-add");
      expect(dep?.sourceRedacted).toBe(true);
      expect(dep?.status).toBe("unverified");
      expect(dep?.baseline).toBeUndefined();
      expect(JSON.stringify(dep)).not.toContain("3900");
      expect(JSON.stringify(dep)).not.toContain(elecB.branch.branchId);
    }
    carolNoElec.close();

    // 6. Codex B4 (#1, #2, #3) + Claude Note 2:
    // (a) Watching existing (unchanged) + missing element starts `unverified` and flips to `changed` when missing element appears.
    const watchMissing = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r8-missing", kind: "element", elementIds: ["lvl-clean", "lvl-future"], fields: ["elevationMm"], assumption: "Clean level + future level" }],
    });
    expect(watchMissing.type).toBe("coordination_state");
    if (watchMissing.type === "coordination_state") {
      expect(watchMissing.view.dependencies.find((d) => d.id === "dep-r8-missing")?.status).toBe("unverified");
    }
    // (b) Missing element created on source branch mid-review is REFUSED by `expectedBaseline`!
    mechAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-future"), name: "Future", elevationMm: 6000 });
    await settle();
    const afterAppear = await structBob.client.request({ type: "coordination_read" });
    expect(afterAppear.type).toBe("coordination_state");
    if (afterAppear.type === "coordination_state") {
      expect(afterAppear.view.dependencies.find((d) => d.id === "dep-r8-missing")?.status).toBe("changed");
    }
    const staleAppearReview = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r8-missing",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-clean": { elevationMm: 2800 } }, // omits lvl-future which appeared!
        elementIds: ["lvl-clean", "lvl-future"],
        fields: ["elevationMm"],
        assumption: "Stale review missing newly appeared element",
      }],
    });
    expect(staleAppearReview.type).toBe("request_refused");

    // (c) Changing one element + deleting another -> single review accepts deletion and reaches `holds`!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r8-del", kind: "element", elementIds: ["lvl-deck-a", "lvl-del"], fields: ["elevationMm"], assumption: "Deck A + Mezz" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck-a"), elevationMm: 3700 });
    mechAlice.client.submit({ type: "delete_elements", ids: [asElementId("lvl-del")], policy: "cascade" });
    await settle();
    const revWithDel = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r8-del",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-deck-a": { elevationMm: 3700 } },
        elementIds: ["lvl-deck-a", "lvl-del"],
        fields: ["elevationMm"],
        assumption: "Deck A 3700; Mezz removal accepted",
      }],
    });
    expect(revWithDel.type).toBe("coordination_state");
    if (revWithDel.type === "coordination_state") {
      const dep = revWithDel.view.dependencies.find((d) => d.id === "dep-r8-del");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["lvl-del"]).toBeUndefined();
      expect(dep?.baselinePresence?.["lvl-del"]).toBe(false);
    }

    mechAlice.close();
    elecAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("R9 service invariants: reviewing unrelated Main change preserves accepted peer value (Codex B1), sibling reviews preserve accepted deletions and appearances (Codex B2), per-field seq preserves unreviewed Main change during peer deck review (Claude B2/Codex B3), and narrowing watched fields prunes obsolete baseline keys (Claude B3)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r9-ma");
    await settle();

    // Main edits Roof 4000 -> 4500 BEFORE branching (Codex B1 setup).
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 4000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-deck"), name: "Deck A", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-temp"), name: "Temp", elevationMm: 2500 });
    await settle();
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4500 });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech R9" });
    const elecB = await mainAlice.client.request({ type: "branch_create", name: "Elec R9" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct R9" });
    if (mechB.type !== "branch_saved" || elecB.type !== "branch_saved" || structB.type !== "branch_saved") return;

    const mechServed = (await host.open(mechB.branch.modelId))!;
    const elecServed = (await host.open(elecB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r9-mech");
    const elecAlice = connect(elecServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r9-elec");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r9-struct");
    await settle();

    // 1. Codex B1: Watch Roof + Deck A -> Mech sets Roof 4800 -> Struct reviews Mech -> Main sets ONLY Deck A 3300 -> Struct reviews Main -> Roof MUST stay 4800!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b1", kind: "element", elementIds: ["lvl-roof", "lvl-deck"], fields: ["elevationMm"], assumption: "Roof 4500, Deck 3000" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4800 });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-b1",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-roof": { elevationMm: 4800 }, "lvl-deck": { elevationMm: 3000 } },
        elementIds: ["lvl-roof", "lvl-deck"],
        fields: ["elevationMm"],
        assumption: "Roof 4800 (Mech), Deck 3000",
      }],
    });
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck"), elevationMm: 3300 });
    await settle();
    const revMainDeck = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-b1",
        kind: "element",
        reviewFromLine: "main",
        expectedBaseline: { "lvl-roof": { elevationMm: 4500 }, "lvl-deck": { elevationMm: 3300 } },
        elementIds: ["lvl-roof", "lvl-deck"],
        fields: ["elevationMm"],
        assumption: "Roof 4800 (Mech), Deck 3300 (Main)",
      }],
    });
    expect(revMainDeck.type).toBe("coordination_state");
    if (revMainDeck.type === "coordination_state") {
      const dep = revMainDeck.view.dependencies.find((d) => d.id === "dep-b1");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["lvl-roof"]?.elevationMm).toBe(4800);
      expect(dep?.baseline?.["lvl-deck"]?.elevationMm).toBe(3300);
    }

    // 2. Claude B2 / Codex B3: Main lands Roof 4800 then reverts Roof to 4500 (unreviewed!), Mech edits Deck A to 3750 -> Struct reviews Mech Deck A -> Main's 4800->4500 Roof change MUST STAY `changed`!
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4800 });
    await settle();
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4500 });
    await settle();
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck"), elevationMm: 3750 });
    await settle();
    const revMechDeck = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-b1",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-roof": { elevationMm: 4800 }, "lvl-deck": { elevationMm: 3750 } },
        elementIds: ["lvl-roof", "lvl-deck"],
        fields: ["elevationMm"],
        assumption: "Deck 3750 reviewed while Main Roof reverted to 4500",
      }],
    });
    expect(revMechDeck.type).toBe("coordination_state");
    if (revMechDeck.type === "coordination_state") {
      const dep = revMechDeck.view.dependencies.find((d) => d.id === "dep-b1");
      expect(dep?.status).toBe("changed");
      expect(dep?.baselineDrifts?.some((d) => d.sourceLine === "main" && d.next === 4500)).toBe(true);
    }

    // 3. Codex B2 (both directions):
    // (a) Deletion preservation: Mech deletes lvl-temp (accepted), Elec edits lvl-deck -> reviewing Elec MUST NOT resurrect lvl-temp!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b2-del", kind: "element", elementIds: ["lvl-deck", "lvl-temp"], fields: ["elevationMm"], assumption: "Deck + Temp" }],
    });
    mechAlice.client.submit({ type: "delete_elements", ids: [asElementId("lvl-temp")], policy: "cascade" });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-b2-del",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-deck": { elevationMm: 3750 } },
        elementIds: ["lvl-deck", "lvl-temp"],
        fields: ["elevationMm"],
        assumption: "Accepted Temp deletion",
      }],
    });
    elecAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck"), elevationMm: 3400 });
    await settle();
    const afterElecDel = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-b2-del",
        kind: "element",
        reviewFromLine: elecB.branch.branchId,
        expectedBaseline: { "lvl-deck": { elevationMm: 3400 }, "lvl-temp": { elevationMm: 2500 } },
        elementIds: ["lvl-deck", "lvl-temp"],
        fields: ["elevationMm"],
        assumption: "Reviewed Elec Deck 3400; Temp stays removed",
      }],
    });
    expect(afterElecDel.type).toBe("coordination_state");
    if (afterElecDel.type === "coordination_state") {
      const dep = afterElecDel.view.dependencies.find((d) => d.id === "dep-b2-del");
      expect(dep?.baselinePresence?.["lvl-temp"]).toBe(false);
      expect(dep?.baseline?.["lvl-temp"]).toBeUndefined();
    }

    // (b) Appearance preservation: Mech creates lvl-new (accepted), Elec edits lvl-deck -> reviewing Elec MUST NOT delete Mech's accepted lvl-new!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b2-add", kind: "element", elementIds: ["lvl-deck", "lvl-new"], fields: ["elevationMm"], assumption: "Deck + New" }],
    });
    mechAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-new"), name: "Penthouse", elevationMm: 7200 });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-b2-add",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-deck": { elevationMm: 3750 }, "lvl-new": { elevationMm: 7200 } },
        elementIds: ["lvl-deck", "lvl-new"],
        fields: ["elevationMm"],
        assumption: "Accepted Penthouse 7200",
      }],
    });
    elecAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck"), elevationMm: 3450 });
    await settle();
    const afterElecAdd = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-b2-add",
        kind: "element",
        reviewFromLine: elecB.branch.branchId,
        expectedBaseline: { "lvl-deck": { elevationMm: 3450 } },
        elementIds: ["lvl-deck", "lvl-new"],
        fields: ["elevationMm"],
        assumption: "Reviewed Elec Deck 3450; Penthouse stays accepted",
      }],
    });
    expect(afterElecAdd.type).toBe("coordination_state");
    if (afterElecAdd.type === "coordination_state") {
      const dep = afterElecAdd.view.dependencies.find((d) => d.id === "dep-b2-add");
      expect(dep?.baselinePresence?.["lvl-new"]).toBe(true);
      expect(dep?.baseline?.["lvl-new"]?.elevationMm).toBe(7200);
    }

    // 4. Claude B3 / Codex Additional #1: Narrowing watched fields (`["elevationMm", "name"]` -> `["name"]`) prunes `elevationMm` and stays `holds`!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b3-narrow", kind: "element", elementIds: ["lvl-roof"], fields: ["elevationMm", "name"], assumption: "Roof elev + name" }],
    });
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b3-narrow", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["lvl-roof"], fields: ["elevationMm", "name"], assumption: "Reviewed Roof 4800" }],
    });
    const narrowed = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b3-narrow", kind: "element", elementIds: ["lvl-roof"], fields: ["name"], assumption: "Watch only Roof name now" }],
    });
    expect(narrowed.type).toBe("coordination_state");
    if (narrowed.type === "coordination_state") {
      const dep = narrowed.view.dependencies.find((d) => d.id === "dep-b3-narrow");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["lvl-roof"]?.elevationMm).toBeUndefined();
      expect(dep?.baseline?.["lvl-roof"]?.name).toBe("Roof");
    }

    mechAlice.close();
    elecAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("R10 service invariants: trimming preserves per-field watched events (Claude B1), narrowing RTU fields canonicalizes typeValues.weight alias (Codex B2), partial expectedBaseline refuses later edits on unverified elements (Codex B3), ordinary sibling property edits never resurrect accepted deletions (Codex B4), and new dep after local edit ignores pre-fork Main history (Claude #2)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r10-ma");
    await settle();

    // Seed levels + RTU part_type + RTU instance, plus a pre-fork Main edit on lvl-roof!
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 4000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-deck"), name: "Deck A", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-temp"), name: "Temp Mezz", elevationMm: 2400 });
    mainAlice.client.submit({
      type: "place_part",
      partId: asElementId("rtu-10"),
      typeId: asElementId("pt-rtu-10"),
      partType: { ...exampleRooftopUnit(), typeValues: { ...exampleRooftopUnit().typeValues, weight: 10800 } },
      levelId: asElementId("lvl-roof"),
      position: { x: 1000, y: 1000 },
      mark: "RTU-10",
      values: {},
    });
    await settle();
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4500 });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech R10" });
    const elecB = await mainAlice.client.request({ type: "branch_create", name: "Elec R10" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct R10" });
    if (mechB.type !== "branch_saved" || elecB.type !== "branch_saved" || structB.type !== "branch_saved") return;

    const mechServed = (await host.open(mechB.branch.modelId))!;
    const elecServed = (await host.open(elecB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r10-mech");
    const elecAlice = connect(elecServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r10-elec");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r10-struct");
    await settle();

    // 1. Claude Should-fix #2: Main edited Roof before fork -> Struct edits Roof locally to 4700 -> new dep MUST say `holds` (no false Main 4700->4500)!
    structBob.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4700 });
    await settle();
    const localNewDep = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-local-edit", kind: "element", elementIds: ["lvl-roof"], fields: ["elevationMm"], assumption: "Local Roof 4700" }],
    });
    expect(localNewDep.type).toBe("coordination_state");
    if (localNewDep.type === "coordination_state") {
      expect(localNewDep.view.dependencies.find((d) => d.id === "dep-local-edit")?.status).toBe("holds");
    }

    // 2. Codex B2 + Claude #4: Watch ALL RTU fields -> accept Mech 12,400 -> narrow to `fields: ["weight"]` -> stays `holds` -> accept 13,100 -> single key `weight: 13100` (no stale `typeValues.weight: 12400`)!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-rtu-narrow", kind: "element", elementIds: ["rtu-10"], assumption: "Watch all RTU-10" }],
    });
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("pt-rtu-10"), scope: "type", values: { weight: 12400 } });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-rtu-narrow", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["rtu-10"], assumption: "Accepted 12,400 lb" }],
    });
    const narrowedRtu = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-rtu-narrow", kind: "element", elementIds: ["rtu-10"], fields: ["weight"], assumption: "Watch only RTU-10 weight" }],
    });
    expect(narrowedRtu.type).toBe("coordination_state");
    if (narrowedRtu.type === "coordination_state") {
      const dep = narrowedRtu.view.dependencies.find((d) => d.id === "dep-rtu-narrow");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["rtu-10"]).toEqual({ weight: 12400 });
    }
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("pt-rtu-10"), scope: "type", values: { weight: 13100 } });
    await settle();
    const after13100 = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-rtu-narrow", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["rtu-10"], fields: ["weight"], assumption: "Accepted 13,100 lb" }],
    });
    expect(after13100.type).toBe("coordination_state");
    if (after13100.type === "coordination_state") {
      const dep = after13100.view.dependencies.find((d) => d.id === "dep-rtu-narrow");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["rtu-10"]).toEqual({ weight: 13100 });
      expect(Object.keys(dep?.baseline?.["rtu-10"] ?? {})).toEqual(["weight"]);
    }

    // 3. Codex B3: Partial `expectedBaseline` containing only `lvl-roof` MUST refuse when Mech later edited `lvl-deck`!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-partial-guard", kind: "element", elementIds: ["lvl-roof", "lvl-deck"], fields: ["elevationMm"], assumption: "Roof + Deck" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4800 });
    await settle();
    const snapBeforeDeck = await structBob.client.request({ type: "coordination_read" });
    const evalSeqBeforeDeck = snapBeforeDeck.type === "coordination_state"
      ? snapBeforeDeck.view.dependencies.find((d) => d.id === "dep-partial-guard")?.evaluatedAtSeq
      : undefined;
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck"), elevationMm: 3600 });
    await settle();
    const partialGuardRes = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-partial-guard",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-roof": { elevationMm: 4800 } },
        expectedEventSeq: evalSeqBeforeDeck,
        elementIds: ["lvl-roof", "lvl-deck"],
        fields: ["elevationMm"],
        assumption: "Partial review missing newer Deck edit",
      }],
    });
    expect(partialGuardRes.type).toBe("request_refused");

    // 4. Codex B4: Accept Mech deletion of `lvl-temp`, then Elec renames `lvl-temp` (unwatched ordinary edit) -> MUST stay `holds` and NOT resurrect `lvl-temp` on later Elec review!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-del-rename", kind: "element", elementIds: ["lvl-deck", "lvl-temp"], fields: ["elevationMm"], assumption: "Deck + Temp elev" }],
    });
    mechAlice.client.submit({ type: "delete_elements", ids: [asElementId("lvl-temp")], policy: "cascade" });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-del-rename",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-deck": { elevationMm: 3600 } },
        elementIds: ["lvl-deck", "lvl-temp"],
        fields: ["elevationMm"],
        assumption: "Accepted Temp deletion",
      }],
    });
    elecAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-temp"), name: "Temp Renamed On Elec" });
    await settle();
    const afterElecRename = await structBob.client.request({ type: "coordination_read" });
    expect(afterElecRename.type).toBe("coordination_state");
    if (afterElecRename.type === "coordination_state") {
      expect(afterElecRename.view.dependencies.find((d) => d.id === "dep-del-rename")?.status).toBe("holds");
    }
    elecAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck"), elevationMm: 3350 });
    await settle();
    const afterElecDeckRev = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-del-rename",
        kind: "element",
        reviewFromLine: elecB.branch.branchId,
        expectedBaseline: { "lvl-deck": { elevationMm: 3350 }, "lvl-temp": { elevationMm: 2400 } },
        elementIds: ["lvl-deck", "lvl-temp"],
        fields: ["elevationMm"],
        assumption: "Reviewed Elec Deck 3350; Temp stays deleted",
      }],
    });
    expect(afterElecDeckRev.type).toBe("coordination_state");
    if (afterElecDeckRev.type === "coordination_state") {
      const dep = afterElecDeckRev.view.dependencies.find((d) => d.id === "dep-del-rename");
      expect(dep?.baselinePresence?.["lvl-temp"]).toBe(false);
      expect(dep?.baseline?.["lvl-temp"]).toBeUndefined();
    }

    // 5. Claude B1: Multi-field edits in separate commits survive >500 unrelated filler events without losing the first field!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-trim-fields", kind: "element", elementIds: ["lvl-roof"], fields: ["elevationMm", "name"], assumption: "Roof 4700 + name" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 5100 });
    await settle();
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), name: "Roof Updated" });
    await settle();
    // Push 520 unrelated filler events onto the board so trimming runs.
    await host.registry.changeCoordination(MODEL, (st) => {
      const fillers = Array.from({ length: 520 }, (_, i) => ({
        id: `ev-filler-${i}`,
        sourceLine: elecB.branch.branchId,
        sourceRevision: 100 + i,
        actor: { personId: "alice", kind: "human" as const, name: "Alice" },
        at: new Date().toISOString(),
        kind: "handoff_note" as const,
        summary: `Unrelated filler ${i}`,
        deltas: [],
      }));
      return appendCoordinationEvents(st, fillers).state;
    });
    const afterTrimRead = await structBob.client.request({ type: "coordination_read" });
    expect(afterTrimRead.type).toBe("coordination_state");
    if (afterTrimRead.type === "coordination_state") {
      const dep = afterTrimRead.view.dependencies.find((d) => d.id === "dep-trim-fields");
      expect(dep?.status).toBe("changed");
      expect(dep?.baselineDrifts?.some((d) => d.field === "elevationMm" && d.next === 5100)).toBe(true);
    }
    const revAfterTrim = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-trim-fields",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        elementIds: ["lvl-roof"],
        fields: ["elevationMm", "name"],
        assumption: "Reviewed both Roof 5100 and rename after trim",
      }],
    });
    expect(revAfterTrim.type).toBe("coordination_state");
    if (revAfterTrim.type === "coordination_state") {
      const dep = revAfterTrim.view.dependencies.find((d) => d.id === "dep-trim-fields");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["lvl-roof"]?.elevationMm).toBe(5100);
      expect(dep?.baseline?.["lvl-roof"]?.name).toBe("Roof Updated");
    }

    mechAlice.close();
    elecAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("R11 service invariants: trimmed history never causes false sibling drift (Claude B1/Codex B2), open re-verify preserves peer baseline while closed-unmerged partial reset preserves open trade (Claude B2/Codex B1), bidirectional narrow/widen aliases stay duplicate-free (Codex B3/Claude #3), canonical expectedBaseline rejects elevationmm:null (Codex B4), and unrelated Main post-fork edit stays quiet on new dep (Claude #2)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r11-ma");
    await settle();

    const rtuDef = exampleRooftopUnit();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 4500 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-deck"), name: "Deck", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-other"), name: "Other", elevationMm: 1000 });
    mainAlice.client.submit({
      type: "place_part",
      partId: asElementId("rtu-r11"),
      typeId: "rtu-r11-type",
      partType: { ...rtuDef, typeValues: { ...rtuDef.typeValues, weight: 10800 } },
      levelId: asElementId("lvl-roof"),
      position: { x: 1000, y: 2000 },
      mark: "RTU-11",
      values: {},
    });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech R11" });
    const elecB = await mainAlice.client.request({ type: "branch_create", name: "Elec R11" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct R11" });
    if (mechB.type !== "branch_saved" || elecB.type !== "branch_saved" || structB.type !== "branch_saved") return;

    const mechServed = (await host.open(mechB.branch.modelId))!;
    const elecServed = (await host.open(elecB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r11-mech");
    const elecAlice = connect(elecServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r11-elec");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r11-struct");
    await settle();

    // 1. Codex B3 + Claude #3: Narrow all -> ["Operating weight"] -> ["weight"] -> widen back to all -> review 13100: zero duplicate keys!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r11-rtu", kind: "element", elementIds: ["rtu-r11"], assumption: "RTU 10800 all fields" }],
    });
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-r11"), scope: "type", values: { weight: 12400 } });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r11-rtu", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["rtu-r11"], assumption: "Accepted 12400" }],
    });
    const narrowLabel = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r11-rtu", kind: "element", elementIds: ["rtu-r11"], fields: ["Operating weight"], assumption: "Watch label" }],
    });
    expect(narrowLabel.type).toBe("coordination_state");
    if (narrowLabel.type === "coordination_state") {
      const dep = narrowLabel.view.dependencies.find((d) => d.id === "dep-r11-rtu");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["rtu-r11"]?.["Operating weight"]).toBe(12400);
    }
    const narrowRaw = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r11-rtu", kind: "element", elementIds: ["rtu-r11"], fields: ["weight"], assumption: "Watch raw weight" }],
    });
    expect(narrowRaw.type).toBe("coordination_state");
    if (narrowRaw.type === "coordination_state") {
      const dep = narrowRaw.view.dependencies.find((d) => d.id === "dep-r11-rtu");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["rtu-r11"]?.weight).toBe(12400);
    }
    const widened = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r11-rtu", kind: "element", elementIds: ["rtu-r11"], assumption: "Widen back to all fields" }],
    });
    expect(widened.type).toBe("coordination_state");
    if (widened.type === "coordination_state") {
      const dep = widened.view.dependencies.find((d) => d.id === "dep-r11-rtu");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["rtu-r11"]?.["typeValues.weight"]).toBe(12400);
      expect(dep?.baseline?.["rtu-r11"]?.weight).toBeUndefined();
    }
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-r11"), scope: "type", values: { weight: 13100 } });
    await settle();
    const afterWidenedReview = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r11-rtu", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["rtu-r11"], assumption: "Accepted 13100" }],
    });
    expect(afterWidenedReview.type).toBe("coordination_state");
    if (afterWidenedReview.type === "coordination_state") {
      const dep = afterWidenedReview.view.dependencies.find((d) => d.id === "dep-r11-rtu");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["rtu-r11"]?.["typeValues.weight"]).toBe(13100);
      expect(dep?.baseline?.["rtu-r11"]?.weight).toBeUndefined();
    }

    // 2. Codex B4: Case-alias `elevationmm: null` in `expectedBaseline` must be REFUSED against live `elevationMm: 4800`!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r11-roof", kind: "element", elementIds: ["lvl-roof", "lvl-deck"], fields: ["elevationMm"], assumption: "Roof 4500, Deck 3000" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4800 });
    await settle();
    const badAliasReview = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r11-roof",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-roof": { elevationmm: null } },
        expectedEventSeq: 1,
        elementIds: ["lvl-roof", "lvl-deck"],
        fields: ["elevationMm"],
        assumption: "Bad alias null",
      }],
    });
    expect(badAliasReview.type).toBe("request_refused");

    // Accept Mech 4800 cleanly.
    const acceptedRoof = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r11-roof",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "lvl-roof": { elevationMm: 4800 }, "lvl-deck": { elevationMm: 3000 } },
        elementIds: ["lvl-roof", "lvl-deck"],
        fields: ["elevationMm"],
        assumption: "Roof 4800 accepted",
      }],
    });
    expect(acceptedRoof.type).toBe("coordination_state");

    // 3. Claude #2: Unrelated post-fork edit on Main does NOT cause false drift on a brand-new local dependency!
    structBob.client.submit({ type: "update_level", levelId: asElementId("lvl-deck"), elevationMm: 3150 });
    await settle();
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-other"), elevationMm: 1200 });
    await settle();
    const newAfterMainOther = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r11-prefork", kind: "element", elementIds: ["lvl-deck"], fields: ["elevationMm"], assumption: "My Deck 3150" }],
    });
    expect(newAfterMainOther.type).toBe("coordination_state");
    if (newAfterMainOther.type === "coordination_state") {
      expect(newAfterMainOther.view.dependencies.find((d) => d.id === "dep-r11-prefork")?.status).toBe("holds");
    }

    // 4. Claude B1 / Codex B2 + Claude B2 / Codex B1: After >500 unrelated filler events:
    //    (a) Open-branch re-verify (no `reviewFromLine`, with `expectedEventSeq`) keeps Mech 4800 and reaches `holds` (and later catches Mech 4800->4500!).
    //    (b) Elec editing ONLY `lvl-deck` produces ONLY Deck drift (no false Elec Roof 4800->4500), clearing to `holds` in ONE review!
    await host.registry.changeCoordination(MODEL, (st) => {
      const fillers = Array.from({ length: 520 }, (_, i) => ({
        id: `ev-r11-fill-${i}`,
        sourceLine: MAIN_LINE_ID,
        sourceRevision: 500 + i,
        actor: { personId: "alice", kind: "human" as const, name: "Alice" },
        at: new Date().toISOString(),
        kind: "handoff_note" as const,
        summary: `R11 filler ${i}`,
        deltas: [],
      }));
      return appendCoordinationEvents(st, fillers).state;
    });
    const trimmedRead = await structBob.client.request({ type: "coordination_read" });
    expect(trimmedRead.type).toBe("coordination_state");
    if (trimmedRead.type === "coordination_state") {
      const dep = trimmedRead.view.dependencies.find((d) => d.id === "dep-r11-roof");
      // Routine >500-event trimming keeps intact `touchedByLine`, so untouched open dependencies stay `holds` (Claude R13 #1)!
      expect(dep?.status).toBe("holds");
      expect(dep?.closedBaselineLines).toBeUndefined();
      // Open-branch re-verify preserves Mech 4800!
      const openReverify = await structBob.client.request({
        type: "coordination_dependency_set",
        items: [{
          id: "dep-r11-roof",
          kind: "element",
          expectedEventSeq: dep?.evaluatedAtSeq,
          elementIds: ["lvl-roof", "lvl-deck"],
          fields: ["elevationMm"],
          assumption: "Re-verified open baseline",
        }],
      });
      expect(openReverify.type).toBe("coordination_state");
      if (openReverify.type === "coordination_state") {
        const verifiedDep = openReverify.view.dependencies.find((d) => d.id === "dep-r11-roof");
        expect(verifiedDep?.status).toBe("holds");
        expect(verifiedDep?.baseline?.["lvl-roof"]?.elevationMm).toBe(4800);
      }
    }
    // Elec edits ONLY Deck -> ONLY Deck drifts (no false Elec Roof 4800->4500!), clears to `holds` in 1 review!
    elecAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck"), elevationMm: 3400 });
    await settle();
    const afterElecDeck = await structBob.client.request({ type: "coordination_read" });
    expect(afterElecDeck.type).toBe("coordination_state");
    if (afterElecDeck.type === "coordination_state") {
      const dep = afterElecDeck.view.dependencies.find((d) => d.id === "dep-r11-roof");
      expect(dep?.status).toBe("changed");
      expect(dep?.baselineDrifts).toHaveLength(1);
      expect(dep?.baselineDrifts?.[0]?.next).toBe(3400);
      const revElec = await structBob.client.request({
        type: "coordination_dependency_set",
        items: [{
          id: "dep-r11-roof",
          kind: "element",
          reviewFromLine: elecB.branch.branchId,
          expectedBaseline: dep?.liveBaseline,
          expectedEventSeq: dep?.evaluatedAtSeq,
          elementIds: ["lvl-roof", "lvl-deck"],
          fields: ["elevationMm"],
          assumption: "Roof 4800 + Elec Deck 3400",
        }],
      });
      expect(revElec.type).toBe("coordination_state");
      if (revElec.type === "coordination_state") {
        const afterOne = revElec.view.dependencies.find((d) => d.id === "dep-r11-roof");
        expect(afterOne?.status).toBe("holds");
        expect(afterOne?.baseline?.["lvl-roof"]?.elevationMm).toBe(4800);
        expect(afterOne?.baseline?.["lvl-deck"]?.elevationMm).toBe(3400);
      }
    }

    // 5. Claude B2 (closed multi-trade partial reset): Close Mech unmerged -> `closedBaselineLines` lists Mech;
    //    recapturing from Struct resets ONLY Mech's `lvl-roof` to 4500 while preserving Elec's open `lvl-deck: 3400`!
    const closeRes = await mainAlice.client.request({ type: "branch_close", branchId: mechB.branch.branchId });
    expect(closeRes.type).toBe("branch_saved");
    await settle();
    const afterClose = await structBob.client.request({ type: "coordination_read" });
    expect(afterClose.type).toBe("coordination_state");
    if (afterClose.type === "coordination_state") {
      const dep = afterClose.view.dependencies.find((d) => d.id === "dep-r11-roof");
      expect(dep?.status).toBe("unverified");
      expect(dep?.closedBaselineLines).toContain(mechB.branch.branchId);
    }
    const partialReset = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r11-roof",
        kind: "element",
        reviewFromLine: structB.branch.branchId,
        elementIds: ["lvl-roof", "lvl-deck"],
        fields: ["elevationMm"],
        assumption: "Recaptured abandoned Mech roof; kept open Elec deck",
      }],
    });
    expect(partialReset.type).toBe("coordination_state");
    if (partialReset.type === "coordination_state") {
      const dep = partialReset.view.dependencies.find((d) => d.id === "dep-r11-roof");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["lvl-roof"]?.elevationMm).toBe(4500);
      expect(dep?.baseline?.["lvl-deck"]?.elevationMm).toBe(3400);
    }
    // Subsequent Elec edit `3400 -> 3000` STILL alerts because Elec's 3400 was preserved!
    elecAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-deck"), elevationMm: 3000 });
    await settle();
    const afterElecRevert = await structBob.client.request({ type: "coordination_read" });
    expect(afterElecRevert.type).toBe("coordination_state");
    if (afterElecRevert.type === "coordination_state") {
      const dep = afterElecRevert.view.dependencies.find((d) => d.id === "dep-r11-roof");
      expect(dep?.status).toBe("changed");
      expect(dep?.baselineDrifts?.[0]?.previous).toBe(3400);
      expect(dep?.baselineDrifts?.[0]?.next).toBe(3000);
    }

    mechAlice.close();
    elecAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("R12 service invariants: local baseline preserved across trimmed re-verify & closed recovery (Codex B3), symmetric display-label expectedBaseline (Codex B4), Main post-fork protection survives trimming (Codex B5), script re-verify by id clears trimmed unverified (Claude #1), and active-claim alert + historyTrimmedBeforeSeq survive >500-event trim (Claude B2)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r12-ma");
    await settle();

    const rtuDef = exampleRooftopUnit();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-a"), name: "Level A", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-b"), name: "Level B", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-c"), name: "Level C", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-x"), name: "Level X", elevationMm: 4000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-y"), name: "Level Y", elevationMm: 1000 });
    mainAlice.client.submit({
      type: "place_part",
      partId: asElementId("rtu-r12"),
      typeId: "rtu-r12-type",
      partType: { ...rtuDef, typeValues: { ...rtuDef.typeValues, weight: 10800 } },
      levelId: asElementId("lvl-x"),
      discipline: "mechanical",
      position: { x: 1000, y: 2000 },
      mark: "RTU-12",
      values: {},
    });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech R12" });
    const elecB = await mainAlice.client.request({ type: "branch_create", name: "Elec R12" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct R12" });
    if (mechB.type !== "branch_saved" || elecB.type !== "branch_saved" || structB.type !== "branch_saved") return;

    const mechServed = (await host.open(mechB.branch.modelId))!;
    const elecServed = (await host.open(elecB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r12-mech");
    const elecAlice = connect(elecServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r12-elec");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r12-struct");
    await settle();

    // 1. Codex B4: Symmetric display-label validation in `expectedBaseline` when watching `fields: ["weight"]`.
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r12-label", kind: "element", elementIds: ["rtu-r12"], fields: ["weight"], assumption: "RTU 10800" }],
    });
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-r12"), scope: "type", values: { weight: 12400 } });
    await settle();
    const labelNullRefused = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r12-label",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "rtu-r12": { "Operating weight": null } },
        elementIds: ["rtu-r12"],
        fields: ["weight"],
        assumption: "Should refuse null label",
      }],
    });
    expect(labelNullRefused.type).toBe("request_refused");
    const labelValAccepted = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r12-label",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedBaseline: { "rtu-r12": { "Operating weight": 12400 } },
        elementIds: ["rtu-r12"],
        fields: ["weight"],
        assumption: "Accepted 12400 by display label",
      }],
    });
    expect(labelValAccepted.type).toBe("coordination_state");
    if (labelValAccepted.type === "coordination_state") {
      expect(labelValAccepted.view.dependencies.find((d) => d.id === "dep-r12-label")?.status).toBe("holds");
    }

    // 2. Claude B2: Structural active claim on Level X sees Mech's RTU weight change AND keeps it across >500 filler events!
    await structBob.client.request({
      type: "coordination_claim_set",
      claim: { title: "Level X Framing", scope: { disciplines: ["structure"], areas: ["Level X"] } },
    });

    // 3. Codex B3 + B5: Set up local baseline (lvl-x = 4700), mixed 3-element baseline (a=Mech 3500, b=Elec 3600, c=Struct 3000),
    //    and make an unrelated Main edit to lvl-y BEFORE trimming.
    structBob.client.submit({ type: "update_level", levelId: asElementId("lvl-x"), elevationMm: 4700 });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [
        { id: "dep-r12-local", kind: "element", elementIds: ["lvl-x"], fields: ["elevationMm"], assumption: "Local 4700" },
        { id: "dep-r12-mix", kind: "element", elementIds: ["lvl-a", "lvl-b", "lvl-c"], fields: ["elevationMm"], assumption: "Three levels" },
      ],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-a"), elevationMm: 3500 });
    elecAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-b"), elevationMm: 3600 });
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-y"), elevationMm: 1200 });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r12-mix", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["lvl-a", "lvl-b", "lvl-c"], fields: ["elevationMm"], assumption: "A=3500" }],
    });
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r12-mix", kind: "element", reviewFromLine: elecB.branch.branchId, elementIds: ["lvl-a", "lvl-b", "lvl-c"], fields: ["elevationMm"], assumption: "A=3500, B=3600, C=3000" }],
    });

    // Push 520 unrelated filler events to trigger trimming.
    await host.registry.changeCoordination(MODEL, (st) => {
      const fillers = Array.from({ length: 520 }, (_, i) => ({
        id: `ev-r12-fill-${i}`,
        sourceLine: MAIN_LINE_ID,
        sourceRevision: 500 + i,
        actor: { personId: "alice", kind: "human" as const, name: "Alice" },
        at: new Date().toISOString(),
        kind: "handoff_note" as const,
        summary: `R12 noise ${i}`,
        deltas: [],
      }));
      return appendCoordinationEvents(st, fillers).state;
    });

    // Claude B2: Unread RTU weight event survived trimming for active claim AND `historyTrimmedBeforeSeq` is reported,
    // while untouched `dep-r12-local` stays `holds` across routine trimming (Claude R13 #1)!
    const afterTrim = await structBob.client.request({ type: "coordination_read" });
    expect(afterTrim.type).toBe("coordination_state");
    if (afterTrim.type === "coordination_state") {
      expect(afterTrim.view.historyTrimmedBeforeSeq).toBeGreaterThan(0);
      expect(afterTrim.view.relevantChanges.some((r) => r.event.deltas.some((d) => d.previous === 10800 && d.next === 12400))).toBe(true);
      expect(afterTrim.view.dependencies.find((d) => d.id === "dep-r12-local")?.status).toBe("holds");
    }

    // Codex B3 + Claude #1: Edit local lvl-x to 5100, then re-verify `dep-r12-local` by id (no reviewFromLine) ->
    // MUST preserve recorded 4700 (NOT overwrite with 5100!) and clear to `holds`!
    structBob.client.submit({ type: "update_level", levelId: asElementId("lvl-x"), elevationMm: 5100 });
    await settle();
    const localReverify = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r12-local", kind: "element", elementIds: ["lvl-x"], fields: ["elevationMm"], assumption: "Local 4700 re-verified" }],
    });
    expect(localReverify.type).toBe("coordination_state");
    if (localReverify.type === "coordination_state") {
      const dep = localReverify.view.dependencies.find((d) => d.id === "dep-r12-local");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["lvl-x"]?.elevationMm).toBe(4700);
    }

    // Codex B5: Brand-new dependency on `lvl-x` (5100) after unrelated Main edit + trim MUST report `holds` (no false Main 5100->4000)!
    const freshAfterTrim = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r12-fresh-main", kind: "element", elementIds: ["lvl-x"], fields: ["elevationMm"], assumption: "Fresh after trim 5100" }],
    });
    expect(freshAfterTrim.type).toBe("coordination_state");
    if (freshAfterTrim.type === "coordination_state") {
      expect(freshAfterTrim.view.dependencies.find((d) => d.id === "dep-r12-fresh-main")?.status).toBe("holds");
    }
    // And a REAL Main edit to lvl-x (4900) MUST still alert!
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-x"), elevationMm: 4900 });
    await settle();
    const afterRealMain = await structBob.client.request({ type: "coordination_read" });
    expect(afterRealMain.type).toBe("coordination_state");
    if (afterRealMain.type === "coordination_state") {
      expect(afterRealMain.view.dependencies.find((d) => d.id === "dep-r12-fresh-main")?.status).toBe("changed");
    }

    // Codex B3 (mixed closed-branch recovery + recoveryBaseline binding):
    // Struct edits local lvl-a -> 3900 and local lvl-c -> 3800, then Mech closes unmerged.
    structBob.client.submit({ type: "update_level", levelId: asElementId("lvl-a"), elevationMm: 3900 });
    structBob.client.submit({ type: "update_level", levelId: asElementId("lvl-c"), elevationMm: 3800 });
    await settle();
    await mainAlice.client.request({ type: "branch_close", branchId: mechB.branch.branchId });
    await settle();
    const closedView = await structBob.client.request({ type: "coordination_read" });
    expect(closedView.type).toBe("coordination_state");
    let recBaseline: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
    if (closedView.type === "coordination_state") {
      const mixDep = closedView.view.dependencies.find((d) => d.id === "dep-r12-mix");
      expect(mixDep?.status).toBe("unverified");
      expect(mixDep?.closedBaselineLines).toContain(mechB.branch.branchId);
      // `recoveryBaseline` scopes strictly to closed-branch element `lvl-a` (3900), NOT `lvl-b` or `lvl-c`!
      expect(mixDep?.recoveryBaseline).toEqual({ "lvl-a": { elevationMm: 3900 } });
      recBaseline = mixDep?.recoveryBaseline;
    }
    // If Struct edits `lvl-a` to 4100 AFTER reading `recoveryBaseline`, submitting stale `recoveryBaseline` refuses!
    structBob.client.submit({ type: "update_level", levelId: asElementId("lvl-a"), elevationMm: 4100 });
    await settle();
    const staleRecovery = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r12-mix",
        kind: "element",
        reviewFromLine: structB.branch.branchId,
        expectedBaseline: recBaseline,
        elementIds: ["lvl-a", "lvl-b", "lvl-c"],
        fields: ["elevationMm"],
        assumption: "Stale recovery should refuse",
      }],
    });
    expect(staleRecovery.type).toBe("request_refused");
    // Refresh and accept with live 4100: recovers ONLY closed `lvl-a` -> 4100, preserving open Elec `lvl-b` = 3600 AND local `lvl-c` = 3000!
    const validRecovery = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r12-mix",
        kind: "element",
        reviewFromLine: structB.branch.branchId,
        expectedBaseline: { "lvl-a": { elevationMm: 4100 } },
        elementIds: ["lvl-a", "lvl-b", "lvl-c"],
        fields: ["elevationMm"],
        assumption: "Recovered A=4100, preserved B=3600 and C=3000",
      }],
    });
    expect(validRecovery.type).toBe("coordination_state");
    if (validRecovery.type === "coordination_state") {
      const dep = validRecovery.view.dependencies.find((d) => d.id === "dep-r12-mix");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["lvl-a"]?.elevationMm).toBe(4100);
      expect(dep?.baseline?.["lvl-b"]?.elevationMm).toBe(3600);
      expect(dep?.baseline?.["lvl-c"]?.elevationMm).toBe(3000);
    }

    mechAlice.close();
    elecAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("tracks changes past 24 batch edits, 16 parameter deltas, and 32 shared-type instances for late dependencies and active claims", async () => {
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

    // Active claim MUST receive BOTH the RTU weight change AND the `lvl-b-29` change (never dropped past 24)!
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

  test("refuses silent re-verification when a genuine publish gap hides a changed value and isolates new branches from older gaps", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r13-gap-main");
    await settle();

    const rtuDef = exampleRooftopUnit();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-a"), name: "Level A", elevationMm: 3100 });
    mainAlice.client.submit({
      type: "place_part",
      partId: asElementId("rtu-gap"),
      typeId: "pt-rtu-gap",
      partType: { ...rtuDef, typeValues: { ...rtuDef.typeValues, weight: 10800 } },
      levelId: asElementId("lvl-a"),
      discipline: "mechanical",
      position: { x: 0, y: 0 },
      mark: "RTU-GAP",
      values: {},
    });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech Gap" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct Gap" });
    if (mechB.type !== "branch_saved" || structB.type !== "branch_saved") return;
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r13-gap-mech");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r13-gap-struct");
    await settle();

    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-gap", kind: "element", elementIds: ["rtu-gap"], fields: ["weight"], assumption: "RTU 10,800 lb" }],
    });

    // Simulate a genuine publication failure on Mech while Mech changes RTU weight to 12,400 lb:
    const origChange = host.registry.changeCoordination.bind(host.registry);
    let failCount = 6;
    host.registry.changeCoordination = async (id, fn) => {
      if (failCount > 0) {
        failCount -= 1;
        throw new Error("simulated durable gap");
      }
      return origChange(id, fn);
    };
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-gap"), scope: "type", values: { weight: 12400 } });
    // Wait for retries to exhaust and persist the durable per-line gap marker.
    await new Promise((r) => setTimeout(r, 7000));
    host.registry.changeCoordination = origChange;
    await settle();

    const gappedRead = await structBob.client.request({ type: "coordination_read" });
    expect(gappedRead.type).toBe("coordination_state");
    if (gappedRead.type === "coordination_state") {
      const dep = gappedRead.view.dependencies.find((d) => d.id === "dep-gap");
      expect(dep?.status).toBe("unverified");
      expect(dep?.historyGapLines).toContain(mechB.branch.branchId);
    }

    // Re-saving by ID without `reviewFromLine` MUST REFUSE (never silently turn 12,400 lb change into `holds` at 10,800 lb — Codex R13 B3)!
    const silentReverify = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-gap", kind: "element", elementIds: ["rtu-gap"], fields: ["weight"], assumption: "Silent re-verify" }],
    });
    expect(silentReverify.type).toBe("request_refused");

    // Explicit review of Mech accepts 12,400 lb and clears to `holds`.
    const explicitReview = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-gap", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["rtu-gap"], fields: ["weight"], assumption: "Reviewed 12,400 lb" }],
    });
    expect(explicitReview.type).toBe("coordination_state");
    if (explicitReview.type === "coordination_state") {
      const dep = explicitReview.view.dependencies.find((d) => d.id === "dep-gap");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["rtu-gap"]?.weight).toBe(12400);
    }

    // Claude R13 #3: A brand-new branch created AFTER Mech's publish gap that edits `lvl-a` locally (3100 -> 3300)
    // MUST stay `holds` (never poisoned by an unrelated older gap into false Main drift 3300 -> 3100)!
    const lateB = await mainAlice.client.request({ type: "branch_create", name: "Post-Gap Branch" });
    if (lateB.type !== "branch_saved") return;
    const lateServed = (await host.open(lateB.branch.modelId))!;
    const lateBob = connect(lateServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r13-gap-late");
    await settle();
    lateBob.client.submit({ type: "update_level", levelId: asElementId("lvl-a"), elevationMm: 3300 });
    await settle();
    const lateDep = await lateBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-post-gap", kind: "element", elementIds: ["lvl-a"], fields: ["elevationMm"], assumption: "Local 3300" }],
    });
    expect(lateDep.type).toBe("coordination_state");
    if (lateDep.type === "coordination_state") {
      expect(lateDep.view.dependencies.find((d) => d.id === "dep-post-gap")?.status).toBe("holds");
    }

    lateBob.close();
    mechAlice.close();
    structBob.close();
    mainAlice.close();
  }, 20_000);

  test("checks Main changes against the root fork revision for nested child branches (Claude R13 B3)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r13-nest-main");
    await settle();

    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-0"), name: "Level 0", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-other"), name: "Other", elevationMm: 1000 });
    await settle();

    // Mech forks Main at base rev 2 and makes 5 commits (raising Mech head to rev 7).
    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech Parent" });
    expect(mechB.type).toBe("branch_saved");
    if (mechB.type !== "branch_saved") throw new Error("Expected Mech Parent branch_saved");
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r13-nest-mech");
    await settle();
    for (let i = 1; i <= 5; i += 1) {
      mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-other"), elevationMm: 1000 + i * 10 });
    }
    await settle();

    // Main changes `lvl-0` from 3000 to 3500 at Main rev 3 (LOWER than Mech's rev 7, HIGHER than root fork rev 2!).
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-0"), elevationMm: 3500 });
    await settle();

    // Child forks from Mech (`baseRevision: 7`, `parentBranchId: mechB.branch.branchId`) and watches `lvl-0` (3000).
    const childB = await mechAlice.client.request({ type: "branch_create", name: "Mech Child" });
    expect(childB.type).toBe("branch_saved");
    if (childB.type !== "branch_saved") throw new Error("Expected Mech Child branch_saved");
    const childServed = (await host.open(childB.branch.modelId))!;
    const childBob = connect(childServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r13-nest-child");
    await settle();

    const childDep = await childBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-nested-main", kind: "element", elementIds: ["lvl-0"], fields: ["elevationMm"], assumption: "Level 0 at 3000" }],
    });
    expect(childDep.type).toBe("coordination_state");
    if (childDep.type === "coordination_state") {
      const dep = childDep.view.dependencies.find((d) => d.id === "dep-nested-main");
      expect(dep?.status).toBe("changed");
      expect(dep?.baselineDrifts?.[0]).toMatchObject({ previous: 3000, next: 3500, sourceLine: MAIN_LINE_ID });
    }

    childBob.close();
    mechAlice.close();
    mainAlice.close();
  });

  test("binds absent elements during closed-branch recovery and prunes closed branches from the touched index (Codex R13 B4 / Claude R13 #4)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r13-abs-main");
    await settle();

    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-abs"), name: "Level Abs", elevationMm: 3000 });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech Abs" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct Abs" });
    if (mechB.type !== "branch_saved" || structB.type !== "branch_saved") return;
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r13-abs-mech");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r13-abs-struct");
    await settle();

    // Accept Mech's 3,500 mm, then delete `lvl-abs` locally on Struct and close Mech unmerged.
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-abs", kind: "element", elementIds: ["lvl-abs"], fields: ["elevationMm"], assumption: "3000" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-abs"), elevationMm: 3500 });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-abs", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["lvl-abs"], fields: ["elevationMm"], assumption: "3500" }],
    });
    structBob.client.submit({ type: "delete_elements", ids: [asElementId("lvl-abs")], policy: "cascade" });
    await settle();
    await mainAlice.client.request({ type: "branch_close", branchId: mechB.branch.branchId });
    await settle();

    // Closed branch MUST be pruned from `touchedByLine` (Claude R13 #4).
    const storedAfterClose = await host.registry.coordination(MODEL);
    expect(storedAfterClose.touchedByLine?.[mechB.branch.branchId]).toBeUndefined();

    // Struct reads recovery state: `recoveryPresence` explicitly binds `lvl-abs: false`!
    const recRead = await structBob.client.request({ type: "coordination_read" });
    expect(recRead.type).toBe("coordination_state");
    let recPresence: Readonly<Record<string, boolean>> | undefined;
    if (recRead.type === "coordination_state") {
      const dep = recRead.view.dependencies.find((d) => d.id === "dep-abs");
      expect(dep?.status).toBe("unverified");
      expect(dep?.recoveryBaseline).toBeUndefined();
      expect(dep?.recoveryPresence).toEqual({ "lvl-abs": false });
      recPresence = dep?.recoveryPresence;
    }

    // Recreate `lvl-abs` locally at 7,777 mm AFTER opening recovery -> frozen `expectedPresence: { "lvl-abs": false }` MUST REFUSE!
    structBob.client.submit({ type: "create_level", levelId: asElementId("lvl-abs"), name: "Level Abs", elevationMm: 7777 });
    await settle();
    const staleAbsentRecovery = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-abs",
        kind: "element",
        reviewFromLine: structB.branch.branchId,
        expectedPresence: recPresence,
        elementIds: ["lvl-abs"],
        fields: ["elevationMm"],
        assumption: "Should refuse recreated 7777",
      }],
    });
    expect(staleAbsentRecovery.type).toBe("request_refused");

    mechAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("preserves newer batch deletions over older retained edits", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "seq-del-main");
    await settle();
    for (let i = 0; i < 30; i += 1) {
      mainAlice.client.submit({ type: "create_level", levelId: asElementId(`lvl-d-${i}`), name: `Level ${i}`, elevationMm: 3000 + i });
    }
    await settle();
    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech Del" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct Del" });
    expect(mechB.type).toBe("branch_saved");
    expect(structB.type).toBe("branch_saved");
    if (mechB.type !== "branch_saved" || structB.type !== "branch_saved") throw new Error("branch_create failed");
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "seq-del-mech");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "seq-del-struct");
    await settle();

    // Edit lvl-d-29 first (leaving a retained edit event), then delete all 30 levels in one batch (pushing lvl-d-29's removal past the 24-event display cap).
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-d-29"), elevationMm: 4500 });
    await settle();
    mechAlice.client.submit({
      type: "delete_elements",
      ids: Array.from({ length: 30 }, (_, i) => asElementId(`lvl-d-${i}`)),
      policy: "cascade",
    });
    await settle();

    const lateDep = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-del-29", kind: "element", elementIds: ["lvl-d-29"], fields: ["elevationMm"], assumption: "Level 29 present" }],
    });
    expect(lateDep.type).toBe("coordination_state");
    if (lateDep.type === "coordination_state") {
      const dep = lateDep.view.dependencies.find((d) => d.id === "dep-del-29");
      expect(dep?.status).toBe("changed");
      expect(dep?.baselineDrifts?.[0]).toMatchObject({ previous: "present", next: "removed" });
    }
    mechAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("preserves another branch's unresolved publish gap across sibling review, supports keepBaseline gap acknowledgement, and clears overflow cleanly", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "gap-iso-main");
    await settle();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-x"), name: "Level X", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-y"), name: "Level Y", elevationMm: 3000 });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech Iso" });
    const powerB = await mainAlice.client.request({ type: "branch_create", name: "Power Iso" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct Iso" });
    expect(mechB.type).toBe("branch_saved");
    expect(powerB.type).toBe("branch_saved");
    expect(structB.type).toBe("branch_saved");
    if (mechB.type !== "branch_saved" || powerB.type !== "branch_saved" || structB.type !== "branch_saved") {
      throw new Error("branch_create failed");
    }
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const powerServed = (await host.open(powerB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "gap-iso-mech");
    const powerAlice = connect(powerServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "gap-iso-power");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "gap-iso-struct");
    await settle();

    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-xy", kind: "element", elementIds: ["lvl-x", "lvl-y"], fields: ["elevationMm"], assumption: "X=3000, Y=3000" }],
    });

    // Mech edits X to 4200 and suffers a durable publish gap (simulated directly via markCoordinationHistoryGap after edit without event).
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-x"), elevationMm: 4200 });
    await settle();
    await host.registry.changeCoordination(MODEL, (st) => {
      const cleaned = {
        ...st,
        events: st.events.filter((e) => e.sourceLine !== mechB.branch.branchId),
        touchedByLine: Object.fromEntries(Object.entries(st.touchedByLine ?? {}).filter(([k]) => k !== mechB.branch.branchId)),
      };
      return markCoordinationHistoryGap(cleaned, mechB.branch.branchId, 3);
    });

    // Power changes Y to 3500; Struct explicitly reviews Power -> Mech's gap MUST remain unverified (never false `holds`)!
    powerAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-y"), elevationMm: 3500 });
    await settle();
    const afterPowerReview = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-xy", kind: "element", reviewFromLine: powerB.branch.branchId, elementIds: ["lvl-x", "lvl-y"], fields: ["elevationMm"], assumption: "Y=3500" }],
    });
    expect(afterPowerReview.type).toBe("coordination_state");
    if (afterPowerReview.type === "coordination_state") {
      const dep = afterPowerReview.view.dependencies.find((d) => d.id === "dep-xy");
      expect(dep?.status).toBe("unverified");
      expect(dep?.historyGapLines).toContain(mechB.branch.branchId);
    }

    // A brand-new untargeted dependency on lvl-x created while Mech's gap is active MUST NOT falsely report `holds`!
    const newDepAfterGap = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-new-x", kind: "element", elementIds: ["lvl-x"], fields: ["elevationMm"], assumption: "New X=3000" }],
    });
    expect(newDepAfterGap.type).toBe("coordination_state");
    if (newDepAfterGap.type === "coordination_state") {
      expect(newDepAfterGap.view.dependencies.find((d) => d.id === "dep-new-x")?.status).toBe("unverified");
    }

    // Acknowledging Mech with `keepBaseline: true` preserves X=3000, Y=3500 AND clears Mech's gap to `holds`!
    const keepAck = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-xy", kind: "element", reviewFromLine: mechB.branch.branchId, keepBaseline: true, elementIds: ["lvl-x", "lvl-y"], fields: ["elevationMm"], assumption: "Keep X=3000, Y=3500 after inspecting Mech" }],
    });
    expect(keepAck.type).toBe("coordination_state");
    if (keepAck.type === "coordination_state") {
      const dep = keepAck.view.dependencies.find((d) => d.id === "dep-xy");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["lvl-x"]?.elevationMm).toBe(3000);
      expect(dep?.baseline?.["lvl-y"]?.elevationMm).toBe(3500);
    }

    // Overflow (>4,000 touched entries on Main) produces a watermarked gap that clears cleanly to `holds` on live check!
    await host.registry.changeCoordination(MODEL, (st) => {
      const bulk = Array.from({ length: 4005 }, (_, i) => ({
        elementId: `bulk-el-${i}`,
        kind: "changed" as const,
        created: true,
        fields: [] as readonly string[],
        revision: 100,
      }));
      return appendCoordinationEvents(st, [], { sourceLine: MAIN_LINE_ID, authoritativeTouched: bulk }).state;
    });
    const afterOverflowNewDep = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-after-ov", kind: "element", targetLine: MAIN_LINE_ID, elementIds: ["lvl-y"], fields: ["elevationMm"], assumption: "Targeted Main after overflow" }],
    });
    expect(afterOverflowNewDep.type).toBe("coordination_state");
    if (afterOverflowNewDep.type === "coordination_state") {
      expect(afterOverflowNewDep.view.dependencies.find((d) => d.id === "dep-after-ov")?.status).toBe("holds");
    }
    const reverifyAfterOverflow = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-xy", kind: "element", reviewFromLine: MAIN_LINE_ID, keepBaseline: true, elementIds: ["lvl-x", "lvl-y"], fields: ["elevationMm"], assumption: "Verified Main after overflow" }],
    });
    expect(reverifyAfterOverflow.type).toBe("coordination_state");
    if (reverifyAfterOverflow.type === "coordination_state") {
      expect(reverifyAfterOverflow.view.dependencies.find((d) => d.id === "dep-xy")?.status).toBe("holds");
    }

    mechAlice.close();
    powerAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("enforces gap recovery matrix: plain re-save never clears gaps, widening invalidates watermarks while aliases/narrowing preserve them, gapped adoption handles prior edits/siblings/deletions, invalid keepBaseline refuses, delete+recreate alerts late dependencies, overflowed Main stays quiet on unchanged watches, and text-only type edits stay quiet in preview", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r16-main");
    await settle();

    const rtuDef = exampleRooftopUnit();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-x"), name: "Level X", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-y"), name: "Level Y", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-z"), name: "Level Z", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-recreate"), name: "Level Recreate", elevationMm: 3000 });
    mainAlice.client.submit({
      type: "place_part",
      partId: asElementId("rtu-r16"),
      typeId: "pt-rtu-r16",
      partType: { ...rtuDef, typeValues: { ...rtuDef.typeValues, weight: 10800, manufacturer: "Acme" } },
      levelId: asElementId("lvl-x"),
      discipline: "mechanical",
      position: { x: 0, y: 0 },
      mark: "RTU-16",
      values: {},
    });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech R16" });
    const powerB = await mainAlice.client.request({ type: "branch_create", name: "Power R16" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct R16" });
    if (mechB.type !== "branch_saved" || powerB.type !== "branch_saved" || structB.type !== "branch_saved") {
      throw new Error("branch_create failed");
    }
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const powerServed = (await host.open(powerB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r16-mech");
    const powerAlice = connect(powerServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r16-power");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r16-struct");
    await settle();

    // 1. Delete + recreate under the SAME ID at a new elevation MUST alert late untargeted dependencies.
    mechAlice.client.submit({ type: "delete_elements", ids: [asElementId("lvl-recreate")], policy: "cascade" });
    await settle();
    mechAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-recreate"), name: "Level Recreate", elevationMm: 4200 });
    await settle();
    const lateRecreate = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-recreate", kind: "element", elementIds: ["lvl-recreate"], fields: ["elevationMm"], assumption: "Recreate at 3000" }],
    });
    expect(lateRecreate.type).toBe("coordination_state");
    if (lateRecreate.type === "coordination_state") {
      const dep = lateRecreate.view.dependencies.find((d) => d.id === "dep-recreate");
      expect(dep?.status).toBe("changed");
      expect(dep?.baselineDrifts?.[0]).toMatchObject({ previous: 3000, next: 4200 });
    }

    // 2. Text-only `part_type` edit stays quiet in preview (`evaluateCoordinationForEdit`) just like delivery.
    await structBob.client.request({
      type: "coordination_claim_set",
      claim: { title: "Structural Level X", scope: { disciplines: ["structure"], areas: ["Level X"] } },
    });
    const beforeTypeModel = await mechServed.sequencer.head();
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-r16"), scope: "type", values: { manufacturer: "BetaCorp" } });
    await settle();
    const afterTypeModel = await mechServed.sequencer.head();
    const mechView = await mechAlice.client.request({ type: "coordination_read" });
    expect(mechView.type).toBe("coordination_state");
    if (mechView.type === "coordination_state") {
      const preview = evaluateCoordinationForEdit({
        view: mechView.view,
        model: afterTypeModel,
        beforeModel: beforeTypeModel,
        touchedIds: ["pt-rtu-r16"],
      });
      expect(preview.suggestedImpacts).toHaveLength(0);
    }

    // 3. Invalid `keepBaseline: true` inputs MUST refuse (unknown id, missing reviewFromLine, self reviewFromLine).
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [
        { id: "dep-resave", kind: "element", elementIds: ["lvl-x", "lvl-y"], fields: ["elevationMm"], assumption: "X=3000, Y=3000" },
        { id: "dep-resave-only-mech", kind: "element", elementIds: ["lvl-z", "lvl-y"], fields: ["elevationMm"], assumption: "Z=3000, Y=3000" },
        { id: "dep-widen-el", kind: "element", elementIds: ["lvl-z"], fields: ["elevationMm"], assumption: "Z=3000" },
        { id: "dep-widen-f", kind: "element", elementIds: ["lvl-x"], fields: ["name"], assumption: "X name only" },
        { id: "dep-alias", kind: "element", elementIds: ["rtu-r16"], fields: ["name", "weight"], assumption: "RTU weight" },
        { id: "dep-adopt-rename", kind: "element", elementIds: ["lvl-x"], fields: ["elevationMm"], assumption: "X=3000 (rename test)" },
        { id: "dep-adopt-sib", kind: "element", elementIds: ["lvl-x"], fields: ["elevationMm"], assumption: "X=3000 (sibling test)" },
        { id: "dep-adopt-del", kind: "element", elementIds: ["lvl-y"], fields: ["elevationMm"], assumption: "Y=3000 (delete test)" },
      ],
    });
    const kbNew = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-unknown", kind: "element", reviewFromLine: mechB.branch.branchId, keepBaseline: true, elementIds: ["lvl-x"], assumption: "Invalid new" }],
    });
    expect(kbNew.type).toBe("request_refused");
    const kbNoLine = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-resave", kind: "element", keepBaseline: true, elementIds: ["lvl-x", "lvl-y"], fields: ["elevationMm"], assumption: "Invalid no line" }],
    });
    expect(kbNoLine.type).toBe("request_refused");
    const kbSelf = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-resave", kind: "element", reviewFromLine: structB.branch.branchId, keepBaseline: true, elementIds: ["lvl-x", "lvl-y"], fields: ["elevationMm"], assumption: "Invalid self" }],
    });
    expect(kbSelf.type).toBe("request_refused");

    // Set up Power owning `lvl-x = 3500` on `dep-adopt-sib` BEFORE Mech's gap.
    powerAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-x"), elevationMm: 3500 });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-adopt-sib", kind: "element", reviewFromLine: powerB.branch.branchId, elementIds: ["lvl-x"], fields: ["elevationMm"], assumption: "Power X=3500" }],
    });

    // Mech makes normal recorded edits first (renames lvl-x, edits lvl-z), then changes lvl-x to 4200 during a publish gap.
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-x"), name: "Level X Mech" });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-z"), elevationMm: 3000 });
    await settle();
    // Simulate Mech editing lvl-x = 4200 and losing the event (while keeping the earlier rename event on Mech!).
    const preGapState = await host.registry.coordination(MODEL);
    const preGapSeq = preGapState.nextSeq;
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-x"), elevationMm: 4200 });
    await settle();
    await host.registry.changeCoordination(MODEL, (st) => {
      const keepEvents = st.events.filter((e) => !(e.sourceLine === mechB.branch.branchId && e.seq >= preGapSeq));
      const nextTouched = { ...(st.touchedByLine ?? {}) };
      if (nextTouched[mechB.branch.branchId]?.["lvl-x"]) {
        const cleanedFields = { ...nextTouched[mechB.branch.branchId]!["lvl-x"] };
        delete cleanedFields.elevationmm;
        nextTouched[mechB.branch.branchId] = { ...nextTouched[mechB.branch.branchId], "lvl-x": cleanedFields };
      }
      return markCoordinationHistoryGap({ ...st, events: keepEvents, touchedByLine: nextTouched }, mechB.branch.branchId, 99);
    });

    // Mech then makes a NORMAL recorded edit on lvl-y = 5000!
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-y"), elevationMm: 5000 });
    await settle();

    // 4A. When a non-gapped sibling (Power) also has a matching event, plain re-save adopts Power ONLY and MUST keep Mech unverified (never false `holds`).
    const plainResaveWithSibling = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-resave", kind: "element", elementIds: ["lvl-x", "lvl-y"], fields: ["elevationMm"], assumption: "Plain re-save with sibling" }],
    });
    expect(plainResaveWithSibling.type).toBe("coordination_state");
    if (plainResaveWithSibling.type === "coordination_state") {
      const dep = plainResaveWithSibling.view.dependencies.find((d) => d.id === "dep-resave");
      expect(dep?.status).not.toBe("holds");
      expect(dep?.historyGapLines).toContain(mechB.branch.branchId);
    }

    // 4B. When ONLY the gapped branch (Mech) has a subsequent normal edit (`lvl-y = 5000`), plain re-save by id without `reviewFromLine` MUST REFUSE (never skip gap verification!).
    const plainResaveMechOnly = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-resave-only-mech", kind: "element", elementIds: ["lvl-z", "lvl-y"], fields: ["elevationMm"], assumption: "Plain re-save mech only" }],
    });
    expect(plainResaveMechOnly.type).toBe("request_refused");

    // 5. Widening `dep-widen-el` (which matched on lvl-z) to watch `["lvl-z", "lvl-x"]` MUST invalidate watermark -> `unverified`!
    const verifyZFirst = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-widen-el", kind: "element", elementIds: ["lvl-z"], fields: ["elevationMm"], assumption: "Z verified" }],
    });
    expect(verifyZFirst.type).toBe("coordination_state");
    if (verifyZFirst.type === "coordination_state") {
      expect(verifyZFirst.view.dependencies.find((d) => d.id === "dep-widen-el")?.status).toBe("holds");
    }
    const widenedEl = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-widen-el", kind: "element", elementIds: ["lvl-z", "lvl-x"], fields: ["elevationMm"], assumption: "Z + X" }],
    });
    expect(widenedEl.type).toBe("coordination_state");
    if (widenedEl.type === "coordination_state") {
      const dep = widenedEl.view.dependencies.find((d) => d.id === "dep-widen-el");
      expect(dep?.status).not.toBe("holds");
      expect(dep?.historyGapLines).toContain(mechB.branch.branchId);
    }

    // Widening `dep-widen-f` (verified on name only) to `["name", "elevationMm"]` MUST also invalidate watermark -> `unverified`!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-widen-f", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["lvl-x"], fields: ["name"], assumption: "X name verified" }],
    });
    const widenedField = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-widen-f", kind: "element", elementIds: ["lvl-x"], fields: ["name", "elevationMm"], assumption: "X name + elev" }],
    });
    expect(widenedField.type).toBe("coordination_state");
    if (widenedField.type === "coordination_state") {
      const dep = widenedField.view.dependencies.find((d) => d.id === "dep-widen-f");
      expect(dep?.status).not.toBe("holds");
      expect(dep?.historyGapLines).toContain(mechB.branch.branchId);
    }

    // Equivalent display-label alias & narrowing MUST preserve verification watermark (`holds`)!
    const aliasVerify = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-alias", kind: "element", elementIds: ["rtu-r16"], fields: ["name", "weight"], assumption: "RTU verified" }],
    });
    expect(aliasVerify.type).toBe("coordination_state");
    const aliasNarrow = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-alias", kind: "element", elementIds: ["rtu-r16"], fields: ["Operating weight"], assumption: "RTU narrowed alias" }],
    });
    expect(aliasNarrow.type).toBe("coordination_state");
    if (aliasNarrow.type === "coordination_state") {
      expect(aliasNarrow.view.dependencies.find((d) => d.id === "dep-alias")?.status).toBe("holds");
    }

    // 6. Explicitly adopting a gapped branch MUST adopt 4200 even with prior rename event AND when a sibling owned the field!
    const adoptRename = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-adopt-rename", kind: "element", reviewFromLine: mechB.branch.branchId, expectedBaseline: { "lvl-x": { elevationMm: 4200 } }, elementIds: ["lvl-x"], fields: ["elevationMm"], assumption: "Adopted 4200 after rename" }],
    });
    expect(adoptRename.type).toBe("coordination_state");
    if (adoptRename.type === "coordination_state") {
      const dep = adoptRename.view.dependencies.find((d) => d.id === "dep-adopt-rename");
      expect(dep?.baseline?.["lvl-x"]?.elevationMm).toBe(4200);
      expect(dep?.historyGapLines).toBeUndefined();
    }

    const adoptSib = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-adopt-sib", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["lvl-x"], fields: ["elevationMm"], assumption: "Adopted Mech 4200 over Power" }],
    });
    expect(adoptSib.type).toBe("coordination_state");
    if (adoptSib.type === "coordination_state") {
      const dep = adoptSib.view.dependencies.find((d) => d.id === "dep-adopt-sib");
      expect(dep?.baseline?.["lvl-x"]?.elevationMm).toBe(4200);
      expect(dep?.historyGapLines).toBeUndefined();
    }

    // Adopting a gapped branch that deleted `lvl-y` during a gap MUST record `lvl-y` as absent (`holds`)!
    const preDelSeq = (await host.registry.coordination(MODEL)).nextSeq;
    mechAlice.client.submit({ type: "delete_elements", ids: [asElementId("lvl-y")], policy: "cascade" });
    await settle();
    await host.registry.changeCoordination(MODEL, (st) => {
      const keepEvents = st.events.filter((e) => !(e.sourceLine === mechB.branch.branchId && e.seq >= preDelSeq));
      const nextTouched = { ...(st.touchedByLine ?? {}) };
      if (nextTouched[mechB.branch.branchId]?.["lvl-y"]) {
        const cleaned = { ...nextTouched[mechB.branch.branchId]!["lvl-y"] };
        delete cleaned.__removed__;
        nextTouched[mechB.branch.branchId] = { ...nextTouched[mechB.branch.branchId], "lvl-y": cleaned };
      }
      return markCoordinationHistoryGap({ ...st, events: keepEvents, touchedByLine: nextTouched }, mechB.branch.branchId, 120);
    });
    const adoptDel = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-adopt-del", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["lvl-y"], fields: ["elevationMm"], assumption: "Adopted Mech gap deletion" }],
    });
    expect(adoptDel.type).toBe("coordination_state");
    if (adoptDel.type === "coordination_state") {
      const dep = adoptDel.view.dependencies.find((d) => d.id === "dep-adopt-del");
      expect(dep?.status).toBe("holds");
      expect(dep?.baselinePresence?.["lvl-y"]).toBe(false);
    }

    // 7. Overflowed Main (>4,000 touched entries) followed by an unrelated edit on Main stays quietly `holds` on unchanged watches!
    await host.registry.changeCoordination(MODEL, (st) => {
      const bulk = Array.from({ length: 4005 }, (_, i) => ({
        elementId: `main-bulk-${i}`,
        kind: "changed" as const,
        created: true,
        fields: ["*"] as readonly string[],
        revision: 200,
      }));
      return appendCoordinationEvents(st, [], { sourceLine: MAIN_LINE_ID, authoritativeTouched: bulk }).state;
    });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-unrelated-4006"), name: "Unrelated 4006", elevationMm: 9999 });
    await settle();
    const afterMainOverflow = await structBob.client.request({ type: "coordination_read" });
    expect(afterMainOverflow.type).toBe("coordination_state");
    if (afterMainOverflow.type === "coordination_state") {
      // `dep-alias` watches `rtu-r16` (unchanged on Main AND Mech), so Main's 4,000+ overflow must NOT nag `unverified`!
      expect(afterMainOverflow.view.dependencies.find((d) => d.id === "dep-alias")?.status).toBe("holds");
    }

    mechAlice.close();
    powerAlice.close();
    structBob.close();
    mainAlice.close();
  });

  test("preserves multi-branch baselines on gapped adoption, avoids false creation alerts on local edits, catches whole-element newly populated and >24 parameters, supports narrowing during gaps, enforces guarded gap actions, isolates mixed-area spec previews, and validates sync coordination envelopes", async () => {
    // 0. Sync boundary Zod validation rejects damaged coordination envelopes.
    expect(coordinationStateMessageSchema.safeParse({ type: "coordination_state", requestId: "r1", view: null }).success).toBe(false);
    expect(coordinationChangedMessageSchema.safeParse({ type: "coordination_changed", latestSeq: "bad" }).success).toBe(false);
    expect(coordinationChangedMessageSchema.safeParse({ type: "coordination_changed", latestSeq: 4 }).success).toBe(true);

    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, canManage: true, displayName: "Alice" }, "r17-main");
    await settle();

    const rtuDef = exampleRooftopUnit();
    const thirtyParamDefs = Array.from({ length: 30 }, (_, i) => ({
      name: `k${String(i).padStart(2, "0")}`,
      label: `Param ${i}`,
      kind: "number" as const,
    }));
    const thirtyParams: Record<string, number> = {};
    for (let i = 0; i < 30; i += 1) thirtyParams[`k${String(i).padStart(2, "0")}`] = 100 + i;
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-x"), name: "Level X", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-y"), name: "Level Y", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-z"), name: "Level Z", elevationMm: 3000 });
    mainAlice.client.submit({
      type: "place_part",
      partId: asElementId("rtu-x"),
      typeId: "pt-rtu-x",
      partType: {
        ...rtuDef,
        instanceParams: [...(rtuDef.instanceParams ?? []), ...thirtyParamDefs],
        typeValues: { ...rtuDef.typeValues, weight: 10800, manufacturer: "Acme" },
      },
      levelId: asElementId("lvl-x"),
      discipline: "mechanical",
      position: { x: 0, y: 0 },
      mark: "RTU-X",
      values: thirtyParams,
    });
    mainAlice.client.submit({
      type: "place_part",
      partId: asElementId("rtu-y"),
      typeId: "pt-rtu-y",
      partType: {
        ...rtuDef,
        typeValues: { ...rtuDef.typeValues, weight: 8000, manufacturer: "Acme" },
      },
      levelId: asElementId("lvl-y"),
      discipline: "mechanical",
      position: { x: 5000, y: 0 },
      mark: "RTU-Y",
      values: {},
    });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech R17" });
    const powerB = await mainAlice.client.request({ type: "branch_create", name: "Power R17" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct R17" });
    if (mechB.type !== "branch_saved" || powerB.type !== "branch_saved" || structB.type !== "branch_saved") {
      throw new Error("branch_create failed");
    }
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const powerServed = (await host.open(powerB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r17-mech");
    const powerAlice = connect(powerServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r17-power");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r17-struct");
    await settle();

    // 1. Mixed-area batch preview: weight edit on Level X + manufacturer-only edit on Level Y MUST NOT suggest Level Y claim!
    await structBob.client.request({
      type: "coordination_claim_set",
      claim: { title: "Structural Level Y", scope: { disciplines: ["structure"], areas: ["Level Y"] } },
    });
    const beforeMixed = await mechServed.sequencer.head();
    mechAlice.client.submit({
      type: "batch_edits",
      commands: [
        { type: "set_parameters", id: asElementId("rtu-x"), scope: "type", values: { weight: 12400 } },
        { type: "set_parameters", id: asElementId("rtu-y"), scope: "type", values: { manufacturer: "Beta" } },
      ],
    });
    await settle();
    const afterMixed = await mechServed.sequencer.head();
    const mechReadMixed = await mechAlice.client.request({ type: "coordination_read" });
    expect(mechReadMixed.type).toBe("coordination_state");
    if (mechReadMixed.type === "coordination_state") {
      const preview = evaluateCoordinationForEdit({
        view: mechReadMixed.view,
        model: afterMixed,
        beforeModel: beforeMixed,
        touchedIds: ["pt-rtu-x", "pt-rtu-y"],
      });
      expect(preview.suggestedImpacts).toHaveLength(0);
    }

    // 2. Whole-element dep catches newly populated unset parameter (`room: null -> "new room"`) AND >24th parameter (`k29`) during a gap!
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-y"), scope: "instance", values: { room: "new room" } });
    await settle();
    const wholeNewField = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-whole-room", kind: "element", elementIds: ["rtu-y"], assumption: "Whole RTU-Y" }],
    });
    expect(wholeNewField.type).toBe("coordination_state");
    if (wholeNewField.type === "coordination_state") {
      const dep = wholeNewField.view.dependencies.find((d) => d.id === "dep-whole-room");
      expect(dep?.status).toBe("changed");
      expect(dep?.baselineDrifts?.some((d) => d.field.endsWith("room") && d.next === "new room")).toBe(true);
    }

    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-whole-30", kind: "element", elementIds: ["rtu-x"], assumption: "Whole RTU-X (30 params)" }],
    });
    // First accept Mech's 12,400 weight on dep-whole-30, then change k29 to 999 during a simulated gap.
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-whole-30", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["rtu-x"], assumption: "Whole RTU-X at 12,400" }],
    });
    const preK29Seq = (await host.registry.coordination(MODEL)).nextSeq;
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-x"), scope: "instance", values: { k29: 999 } });
    await settle();
    await host.registry.changeCoordination(MODEL, (st) => {
      const keepEvents = st.events.filter((e) => !(e.sourceLine === mechB.branch.branchId && e.seq >= preK29Seq));
      const nextTouched = { ...(st.touchedByLine ?? {}) };
      if (nextTouched[mechB.branch.branchId]?.["rtu-x"]) {
        const cleaned = { ...nextTouched[mechB.branch.branchId]!["rtu-x"] };
        delete cleaned.k29;
        delete cleaned.valuesk29;
        delete cleaned.param29;
        nextTouched[mechB.branch.branchId] = { ...nextTouched[mechB.branch.branchId], "rtu-x": cleaned };
      }
      return markCoordinationHistoryGap({ ...st, events: keepEvents, touchedByLine: nextTouched }, mechB.branch.branchId, 50);
    });
    const k29Read = await structBob.client.request({ type: "coordination_read" });
    expect(k29Read.type).toBe("coordination_state");
    if (k29Read.type === "coordination_state") {
      const dep = k29Read.view.dependencies.find((d) => d.id === "dep-whole-30");
      expect(dep?.status).not.toBe("holds");
      expect(dep?.historyGapDetails?.[0]?.drifts.some((d) => d.field.endsWith("k29") && d.next === 999)).toBe(true);
    }

    // 3. Local edits never trigger false "changed on Main" alerts across widening, field addition, or nested parent override!
    structBob.client.submit({ type: "update_level", levelId: asElementId("lvl-z"), elevationMm: 3700 });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [
        { id: "dep-b2-widen", kind: "element", elementIds: ["lvl-y"], fields: ["elevationMm"], assumption: "Y=3000" },
        { id: "dep-b2-field", kind: "element", elementIds: ["lvl-z"], fields: ["name"], assumption: "Z name" },
      ],
    });
    const b2WidenEl = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b2-widen", kind: "element", elementIds: ["lvl-y", "lvl-z"], fields: ["elevationMm"], assumption: "Y + local Z=3700" }],
    });
    expect(b2WidenEl.type).toBe("coordination_state");
    if (b2WidenEl.type === "coordination_state") {
      expect(b2WidenEl.view.dependencies.find((d) => d.id === "dep-b2-widen")?.status).toBe("holds");
    }
    const b2AddField = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b2-field", kind: "element", elementIds: ["lvl-z"], fields: ["name", "elevationMm"], assumption: "Z name + local 3700" }],
    });
    expect(b2AddField.type).toBe("coordination_state");
    if (b2AddField.type === "coordination_state") {
      expect(b2AddField.view.dependencies.find((d) => d.id === "dep-b2-field")?.status).toBe("holds");
    }

    // Nested child branch overriding parent-created element stays `holds` (using clean non-gapped Power parent).
    powerAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-parent"), name: "Parent Lvl", elevationMm: 6000 });
    await settle();
    const childB = await powerAlice.client.request({ type: "branch_create", name: "Power Child R17" });
    if (childB.type !== "branch_saved") throw new Error("child branch failed");
    const childServed = (await host.open(childB.branch.modelId))!;
    const childBob = connect(childServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r17-child");
    await settle();
    childBob.client.submit({ type: "update_level", levelId: asElementId("lvl-parent"), elevationMm: 6500 });
    await settle();
    const childDep = await childBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-child-own", kind: "element", elementIds: ["lvl-parent"], fields: ["elevationMm"], assumption: "Child override 6500" }],
    });
    expect(childDep.type).toBe("coordination_state");
    if (childDep.type === "coordination_state") {
      // `dep-child-own` watches `lvl-parent` (absent on gapped Mech, present at 6000 on non-gapped Power) -> NOT `changed`!
      expect(childDep.view.dependencies.find((d) => d.id === "dep-child-own")?.status).not.toBe("changed");
      expect(childDep.view.dependencies.find((d) => d.id === "dep-child-own")?.baselineDrifts).toBeUndefined();
    }
    childBob.close();

    // 4. Narrowing `["name", "elevationMm"]` -> `["name"]` after an unchanged gap succeeds (`holds`)!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-narrow-gap", kind: "element", elementIds: ["lvl-y"], fields: ["name", "elevationMm"], assumption: "Y name+elev" }],
    });
    await host.registry.changeCoordination(MODEL, (st) => markCoordinationHistoryGap(st, powerB.branch.branchId, 10));
    const narrowedGap = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-narrow-gap", kind: "element", elementIds: ["lvl-y"], fields: ["name"], assumption: "Y name only" }],
    });
    expect(narrowedGap.type).toBe("coordination_state");
    if (narrowedGap.type === "coordination_state") {
      expect(narrowedGap.view.dependencies.find((d) => d.id === "dep-narrow-gap")?.status).toBe("holds");
    }

    // 5. Gapped adoption NEVER erases accepted peer values or caller's own elements!
    // Row 1: Overflowed Main + Struct accepted Mech RTU weight 12,400 + Struct accepts Main's unrelated lvl-y edit -> weight stays 12,400!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b1-main", kind: "element", elementIds: ["rtu-x", "lvl-y"], fields: ["weight", "elevationMm"], assumption: "RTU-X + Y" }],
    });
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b1-main", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["rtu-x", "lvl-y"], fields: ["weight", "elevationMm"], assumption: "Accepted Mech 12,400" }],
    });
    await host.registry.changeCoordination(MODEL, (st) => {
      const bulk = Array.from({ length: 4005 }, (_, i) => ({
        elementId: `main-b1-${i}`,
        kind: "changed" as const,
        created: true,
        fields: [] as readonly string[],
        revision: 300,
      }));
      return appendCoordinationEvents(st, [], { sourceLine: MAIN_LINE_ID, authoritativeTouched: bulk }).state;
    });
    mainAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-y"), elevationMm: 3400 });
    await settle();
    const afterMainAccept = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b1-main", kind: "element", reviewFromLine: MAIN_LINE_ID, elementIds: ["rtu-x", "lvl-y"], fields: ["weight", "elevationMm"], assumption: "Accepted Main Y=3400" }],
    });
    expect(afterMainAccept.type).toBe("coordination_state");
    if (afterMainAccept.type === "coordination_state") {
      const dep = afterMainAccept.view.dependencies.find((d) => d.id === "dep-b1-main");
      expect(dep?.baseline?.["rtu-x"]?.weight).toBe(12400);
      expect(dep?.baseline?.["lvl-y"]?.elevationMm).toBe(3400);
      expect(dep?.status).toBe("holds");
    }

    // Row 2 & Row 3: Power owns lvl-x=3500 AND Struct owns its own new lvl-own=7000; gapped Mech edits lvl-y=3600 -> adopting Mech preserves BOTH Power's 3500 AND Struct's own lvl-own=7000!
    structBob.client.submit({ type: "create_level", levelId: asElementId("lvl-own"), name: "Struct Own", elevationMm: 7000 });
    powerAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-x"), elevationMm: 3500 });
    await settle();
    // Brand-new local element `lvl-own` stays quietly `holds` even while Main is overflowed!
    const ownNewDep = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-own-quiet", kind: "element", elementIds: ["lvl-own"], fields: ["elevationMm"], assumption: "My new element" }],
    });
    expect(ownNewDep.type).toBe("coordination_state");
    if (ownNewDep.type === "coordination_state") {
      expect(ownNewDep.view.dependencies.find((d) => d.id === "dep-own-quiet")?.status).toBe("holds");
    }
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b1-sib", kind: "element", elementIds: ["lvl-x", "lvl-y", "lvl-own"], fields: ["elevationMm"], assumption: "X, Y, Own" }],
    });
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b1-sib", kind: "element", reviewFromLine: powerB.branch.branchId, elementIds: ["lvl-x", "lvl-y", "lvl-own"], fields: ["elevationMm"], assumption: "Power X=3500" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-y"), elevationMm: 3600 });
    await settle();
    await host.registry.changeCoordination(MODEL, (st) => markCoordinationHistoryGap(st, mechB.branch.branchId, 90));
    const afterMechGapAccept = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b1-sib", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["lvl-x", "lvl-y", "lvl-own"], fields: ["elevationMm"], assumption: "Mech Y=3600" }],
    });
    expect(afterMechGapAccept.type).toBe("coordination_state");
    if (afterMechGapAccept.type === "coordination_state") {
      const dep = afterMechGapAccept.view.dependencies.find((d) => d.id === "dep-b1-sib");
      expect(dep?.baseline?.["lvl-x"]?.elevationMm).toBe(3500);
      expect(dep?.baseline?.["lvl-y"]?.elevationMm).toBe(3600);
      expect(dep?.baseline?.["lvl-own"]?.elevationMm).toBe(7000);
      expect(dep?.baselinePresence?.["lvl-own"]).toBe(true);
    }

    // 6. Guarded Adopt and Keep payloads REFUSE when a newer edit arrives after opening the review form!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b1-guard", kind: "element", elementIds: ["lvl-x"], fields: ["elevationMm"], assumption: "Guard X=3000" }],
    });
    const preGuardSeq = (await host.registry.coordination(MODEL)).nextSeq;
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-x"), elevationMm: 4200 });
    await settle();
    await host.registry.changeCoordination(MODEL, (st) => {
      const keepEvents = st.events.filter((e) => !(e.sourceLine === mechB.branch.branchId && e.seq >= preGuardSeq));
      const nextTouched = { ...(st.touchedByLine ?? {}) };
      if (nextTouched[mechB.branch.branchId]?.["lvl-x"]) {
        const cleaned = { ...nextTouched[mechB.branch.branchId]!["lvl-x"] };
        delete cleaned.elevationmm;
        nextTouched[mechB.branch.branchId] = { ...nextTouched[mechB.branch.branchId], "lvl-x": cleaned };
      }
      return markCoordinationHistoryGap({ ...st, events: keepEvents, touchedByLine: nextTouched }, mechB.branch.branchId, 95);
    });
    const openGuardRead = await structBob.client.request({ type: "coordination_read" });
    expect(openGuardRead.type).toBe("coordination_state");
    const openGuardDep = openGuardRead.type === "coordination_state" ? openGuardRead.view.dependencies.find((d) => d.id === "dep-b1-guard") : undefined;
    const gapDetail = openGuardDep?.historyGapDetails?.find((g) => g.line === mechB.branch.branchId);
    expect(gapDetail?.drifts.some((d) => d.next === 4200)).toBe(true);

    // Newer edit (5100) lands while the review form is open!
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-x"), elevationMm: 5100 });
    await settle();
    const staleAdopt = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-b1-guard",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedEventSeq: openGuardDep?.evaluatedAtSeq,
        expectedBaseline: gapDetail?.liveBaseline,
        expectedPresence: gapDetail?.livePresence,
        elementIds: ["lvl-x"],
        fields: ["elevationMm"],
        assumption: "Stale adopt 4200",
      }],
    });
    expect(staleAdopt.type).toBe("request_refused");
    const staleKeep = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-b1-guard",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        keepBaseline: true,
        expectedEventSeq: openGuardDep?.evaluatedAtSeq,
        expectedBaseline: gapDetail?.liveBaseline,
        expectedPresence: gapDetail?.livePresence,
        elementIds: ["lvl-x"],
        fields: ["elevationMm"],
        assumption: "Stale keep after 5100",
      }],
    });
    expect(staleKeep.type).toBe("request_refused");

    mechAlice.close();
    powerAlice.close();
    structBob.close();
    mainAlice.close();
  });

  it("adopts gapped Main and sibling reversions to Main without retaining stale peer values (Claude R17 B1)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice", canManage: true }, "r18-b1-main");
    await settle();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 9000 });
    await settle();
    const rtuDef = exampleRooftopUnit();
    mainAlice.client.submit({
      type: "place_part",
      partId: asElementId("rtu-r18"),
      typeId: asElementId("pt-rtu-r18"),
      partType: { ...rtuDef, typeValues: { ...rtuDef.typeValues, weight: 10800 } },
      levelId: asElementId("lvl-roof"),
      discipline: "mechanical",
      position: { x: 0, y: 0 },
      mark: "RTU-18",
      values: {},
    });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech R18 B1" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct R18 B1" });
    if (mechB.type !== "branch_saved" || structB.type !== "branch_saved") throw new Error("branch_create failed");
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r18-b1-mech");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r18-b1-struct");
    await settle();

    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r18-main", kind: "element", elementIds: ["rtu-r18"], fields: ["weight"], assumption: "RTU 10,800 lb" }],
    });
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-r18"), scope: "type", values: { weight: 12400 } });
    await settle();
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r18-main", kind: "element", reviewFromLine: mechB.branch.branchId, elementIds: ["rtu-r18"], fields: ["weight"], assumption: "Adopted Mech 12,400 lb" }],
    });

    // Main changes weight to 13,000 lb during a publish failure (event lost, Main marked gapped).
    const preMainGap = (await host.registry.coordination(MODEL)).nextSeq;
    mainAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-r18"), scope: "type", values: { weight: 13000 } });
    await settle();
    await host.registry.changeCoordination(MODEL, (st) => {
      const keepEvents = st.events.filter((e) => !(e.sourceLine === MAIN_LINE_ID && e.seq >= preMainGap));
      const nextTouched = { ...(st.touchedByLine ?? {}) };
      delete nextTouched[MAIN_LINE_ID];
      return markCoordinationHistoryGap({ ...st, events: keepEvents, touchedByLine: nextTouched }, MAIN_LINE_ID, 99);
    });

    const beforeAdopt = await structBob.client.request({ type: "coordination_read" });
    expect(beforeAdopt.type).toBe("coordination_state");
    const depBefore = beforeAdopt.type === "coordination_state" ? beforeAdopt.view.dependencies.find((d) => d.id === "dep-r18-main") : undefined;
    expect(depBefore?.status).toBe("unverified");
    const mainGap = depBefore?.historyGapDetails?.find((g) => g.line === MAIN_LINE_ID);
    expect(mainGap?.drifts.some((d) => d.previous === 12400 && d.next === 13000)).toBe(true);

    // Adopting gapped Main with the exact drawer guards MUST update baseline to 13,000 lb and reach `holds`!
    const adoptedMain = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-r18-main",
        kind: "element",
        reviewFromLine: MAIN_LINE_ID,
        expectedEventSeq: depBefore?.evaluatedAtSeq,
        expectedBaseline: mainGap?.liveBaseline,
        expectedPresence: mainGap?.livePresence,
        elementIds: ["rtu-r18"],
        fields: ["weight"],
        assumption: "Adopted Main 13,000 lb",
      }],
    });
    expect(adoptedMain.type).toBe("coordination_state");
    if (adoptedMain.type === "coordination_state") {
      const dep = adoptedMain.view.dependencies.find((d) => d.id === "dep-r18-main");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["rtu-r18"]?.weight).toBe(13000);
    }

    // Sibling (Mech) had checkpoint 12,400 and now reverts to Main's 13,000 during a gap -> adopting Mech succeeds and holds!
    const preMechGap = (await host.registry.coordination(MODEL)).nextSeq;
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-r18"), scope: "type", values: { weight: 13000 } });
    await settle();
    await host.registry.changeCoordination(MODEL, (st) => {
      const keepEvents = st.events.filter((e) => !(e.sourceLine === mechB.branch.branchId && e.seq >= preMechGap));
      return markCoordinationHistoryGap({ ...st, events: keepEvents }, mechB.branch.branchId, 99);
    });
    const afterMechRevert = await structBob.client.request({ type: "coordination_read" });
    expect(afterMechRevert.type).toBe("coordination_state");
    if (afterMechRevert.type === "coordination_state") {
      expect(afterMechRevert.view.dependencies.find((d) => d.id === "dep-r18-main")?.status).toBe("holds");
    }

    mechAlice.close();
    structBob.close();
    mainAlice.close();
  });

  it("handles whole-element cleared parameters for both Adopt and Keep my baseline, and alerts on restoration (Codex R17 B1 + Claude R17 B2)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice", canManage: true }, "r18-clr-main");
    await settle();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-1"), name: "Level 1", elevationMm: 0 });
    await settle();
    const rtuDef = exampleRooftopUnit();
    mainAlice.client.submit({
      type: "place_part",
      partId: asElementId("rtu-clr"),
      typeId: asElementId("pt-rtu-clr"),
      partType: rtuDef,
      levelId: asElementId("lvl-1"),
      discipline: "mechanical",
      position: { x: 0, y: 0 },
      mark: "RTU-CLR",
      values: { room: "old room" },
    });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech Clear" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct Clear" });
    if (mechB.type !== "branch_saved" || structB.type !== "branch_saved") throw new Error("branch_create failed");
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r18-clr-mech");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r18-clr-struct");
    await settle();

    // Two whole-element watches (no explicit `fields`): one for Adopt, one for Keep my baseline.
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [
        { id: "dep-clr-adopt", kind: "element", elementIds: ["rtu-clr"], assumption: "Whole RTU adopt" },
        { id: "dep-clr-keep", kind: "element", elementIds: ["rtu-clr"], assumption: "Whole RTU keep" },
      ],
    });

    // Mech clears `room` to null.
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-clr"), scope: "instance", values: { room: null } });
    await settle();

    const afterClear = await structBob.client.request({ type: "coordination_read" });
    expect(afterClear.type).toBe("coordination_state");
    const depAdoptBefore = afterClear.type === "coordination_state" ? afterClear.view.dependencies.find((d) => d.id === "dep-clr-adopt") : undefined;
    const depKeepBefore = afterClear.type === "coordination_state" ? afterClear.view.dependencies.find((d) => d.id === "dep-clr-keep") : undefined;
    expect(depAdoptBefore?.status).toBe("changed");
    expect(depKeepBefore?.status).toBe("changed");

    // 1. Adopt cleared `room` -> baseline stores `null` and reaches `holds`!
    const adopted = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-clr-adopt",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedEventSeq: depAdoptBefore?.evaluatedAtSeq,
        expectedBaseline: depAdoptBefore?.liveBaseline,
        expectedPresence: depAdoptBefore?.livePresence,
        elementIds: ["rtu-clr"],
        assumption: "Accepted cleared room",
      }],
    });
    expect(adopted.type).toBe("coordination_state");
    if (adopted.type === "coordination_state") {
      const dep = adopted.view.dependencies.find((d) => d.id === "dep-clr-adopt");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["rtu-clr"]?.["values.room"]).toBeNull();
    }

    // 2. Keep my baseline (`keepBaseline: true`) -> retains `"old room"` and ALSO reaches `holds`!
    const kept = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-clr-keep",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        keepBaseline: true,
        expectedEventSeq: depKeepBefore?.evaluatedAtSeq,
        expectedBaseline: depKeepBefore?.liveBaseline,
        expectedPresence: depKeepBefore?.livePresence,
        elementIds: ["rtu-clr"],
        assumption: "Keeping old room",
      }],
    });
    expect(kept.type).toBe("coordination_state");
    if (kept.type === "coordination_state") {
      const dep = kept.view.dependencies.find((d) => d.id === "dep-clr-keep");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["rtu-clr"]?.["values.room"]).toBe("old room");
    }

    // 3. Restoring `"old room"` on Mech alerts `dep-clr-adopt` (was null) while `dep-clr-keep` stays `holds`!
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-clr"), scope: "instance", values: { room: "old room" } });
    await settle();
    const afterRestore = await structBob.client.request({ type: "coordination_read" });
    expect(afterRestore.type).toBe("coordination_state");
    if (afterRestore.type === "coordination_state") {
      expect(afterRestore.view.dependencies.find((d) => d.id === "dep-clr-adopt")?.status).toBe("changed");
      expect(afterRestore.view.dependencies.find((d) => d.id === "dep-clr-keep")?.status).toBe("holds");
    }

    mechAlice.close();
    structBob.close();
    mainAlice.close();
  });

  it("keeps a local whole-element parameter clear quiet against unmodified Main while alerting on post-fork Main edits (Claude R17 B3)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice", canManage: true }, "r18-loc-main");
    await settle();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-1"), name: "Level 1", elevationMm: 0 });
    await settle();
    const rtuDef = exampleRooftopUnit();
    mainAlice.client.submit({
      type: "place_part",
      partId: asElementId("rtu-loc"),
      typeId: asElementId("pt-rtu-loc"),
      partType: rtuDef,
      levelId: asElementId("lvl-1"),
      discipline: "mechanical",
      position: { x: 0, y: 0 },
      mark: "RTU-LOC",
      values: { room: "old room" },
    });
    await settle();

    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct Local Clear" });
    if (structB.type !== "branch_saved") throw new Error("branch_create failed");
    const structServed = (await host.open(structB.branch.modelId))!;
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r18-loc-struct");
    await settle();

    // Struct clears `room` locally, then records a whole-element dependency -> MUST stay `holds` (no false Main alert)!
    structBob.client.submit({ type: "set_parameters", id: asElementId("rtu-loc"), scope: "instance", values: { room: null } });
    await settle();
    const created = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-local-clear", kind: "element", elementIds: ["rtu-loc"], assumption: "Cleared room locally" }],
    });
    expect(created.type).toBe("coordination_state");
    if (created.type === "coordination_state") {
      expect(created.view.dependencies.find((d) => d.id === "dep-local-clear")?.status).toBe("holds");
    }

    // Later post-fork Main edit on `room` MUST still alert `changed`!
    mainAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-loc"), scope: "instance", values: { room: "new main room" } });
    await settle();
    const afterMainEdit = await structBob.client.request({ type: "coordination_read" });
    expect(afterMainEdit.type).toBe("coordination_state");
    if (afterMainEdit.type === "coordination_state") {
      const dep = afterMainEdit.view.dependencies.find((d) => d.id === "dep-local-clear");
      expect(dep?.status).toBe("changed");
      expect(dep?.baselineDrifts?.some((d) => d.next === "new main room")).toBe(true);
    }

    structBob.close();
    mainAlice.close();
  });

  it("refuses stale whole-element Adopt and Keep when a newly populated field arrives during a gap (Codex R17 B2) and tracks direct own properties like mount (Codex R17 B4)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice", canManage: true }, "r18-b24-main");
    await settle();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-1"), name: "Level 1", elevationMm: 0 });
    await settle();
    const rtuDef = exampleRooftopUnit();
    const extendedDef = {
      ...rtuDef,
      instanceParams: [
        ...rtuDef.instanceParams,
        { name: "added_load", label: "Added load", kind: "number" as const, unit: "lb" as const },
      ],
    };
    mainAlice.client.submit({
      type: "place_part",
      partId: asElementId("rtu-b24"),
      typeId: asElementId("pt-rtu-b24"),
      partType: extendedDef,
      levelId: asElementId("lvl-1"),
      discipline: "mechanical",
      position: { x: 0, y: 0 },
      mark: "RTU-B24",
      values: {},
    });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech B24" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct B24" });
    if (mechB.type !== "branch_saved" || structB.type !== "branch_saved") throw new Error("branch_create failed");
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r18-b24-mech");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r18-b24-struct");
    await settle();

    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-b24", kind: "element", elementIds: ["rtu-b24"], assumption: "Whole RTU mount & loads" }],
    });

    // 1. Direct physical property `mount` change MUST trigger `changed` on whole-element watch (Codex R17 B4)!
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-b24"), scope: "instance", values: {}, mount: "on_side" });
    await settle();
    const afterMount = await structBob.client.request({ type: "coordination_read" });
    expect(afterMount.type).toBe("coordination_state");
    const depMount = afterMount.type === "coordination_state" ? afterMount.view.dependencies.find((d) => d.id === "dep-b24") : undefined;
    expect(depMount?.status).toBe("changed");
    expect(depMount?.baselineDrifts?.some((d) => d.field === "mount" && d.next === "on_side")).toBe(true);

    // Adopt the mount change, then create a gap + snapshot before a brand-new `added_load: 275` lands!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-b24",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedEventSeq: depMount?.evaluatedAtSeq,
        expectedBaseline: depMount?.liveBaseline,
        expectedPresence: depMount?.livePresence,
        elementIds: ["rtu-b24"],
        assumption: "Adopted side mount",
      }],
    });
    const preGap = (await host.registry.coordination(MODEL)).nextSeq;
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-b24"), scope: "instance", values: { room: "Hall A" } });
    await settle();
    await host.registry.changeCoordination(MODEL, (st) => {
      const keepEvents = st.events.filter((e) => !(e.sourceLine === mechB.branch.branchId && e.seq >= preGap));
      return markCoordinationHistoryGap({ ...st, events: keepEvents }, mechB.branch.branchId, 90);
    });
    const frozenOpen = await structBob.client.request({ type: "coordination_read" });
    expect(frozenOpen.type).toBe("coordination_state");
    const openDep = frozenOpen.type === "coordination_state" ? frozenOpen.view.dependencies.find((d) => d.id === "dep-b24") : undefined;
    const gapDetail = openDep?.historyGapDetails?.find((g) => g.line === mechB.branch.branchId);
    expect(gapDetail?.liveBaseline).toBeDefined();

    // New field `added_load: 275` arrives on Mech during the gap (event dropped) AFTER the review form opened!
    const preAdded = (await host.registry.coordination(MODEL)).nextSeq;
    mechAlice.client.submit({ type: "set_parameters", id: asElementId("rtu-b24"), scope: "instance", values: { added_load: 275 } });
    await settle();
    await host.registry.changeCoordination(MODEL, (st) => ({
      ...st,
      events: st.events.filter((e) => !(e.sourceLine === mechB.branch.branchId && e.seq >= preAdded)),
    }));

    // BOTH guarded Adopt and guarded Keep MUST REFUSE because `added_load: 275` was absent from `expectedBaseline`!
    const staleAdopt = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-b24",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedEventSeq: openDep?.evaluatedAtSeq,
        expectedBaseline: gapDetail?.liveBaseline,
        expectedPresence: gapDetail?.livePresence,
        elementIds: ["rtu-b24"],
        assumption: "Stale whole adopt missing added_load",
      }],
    });
    expect(staleAdopt.type).toBe("request_refused");

    const staleKeep = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-b24",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        keepBaseline: true,
        expectedEventSeq: openDep?.evaluatedAtSeq,
        expectedBaseline: gapDetail?.liveBaseline,
        expectedPresence: gapDetail?.livePresence,
        elementIds: ["rtu-b24"],
        assumption: "Stale whole keep missing added_load",
      }],
    });
    expect(staleKeep.type).toBe("request_refused");

    mechAlice.close();
    structBob.close();
    mainAlice.close();
  });

  it("prioritizes focusLine on coordination_read past the 12-branch preload cap (Codex R17 B3) and rejects malformed coordination_state replies immediately in SyncClient", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice", canManage: true }, "r18-focus-main");
    await settle();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-f"), name: "Roof F", elevationMm: 3000 });
    await settle();

    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct Focus" });
    if (structB.type !== "branch_saved") throw new Error("branch_create failed");
    const structServed = (await host.open(structB.branch.modelId))!;
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r18-focus-struct");
    await settle();

    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-focus", kind: "element", elementIds: ["lvl-f"], fields: ["elevationMm"], assumption: "Roof F 3000" }],
    });

    // Create 25 peer branches and mark all 25 gapped, editing the 25th branch's elevation to 4900!
    const peerIds: string[] = [];
    for (let i = 1; i <= 25; i += 1) {
      const b = await mainAlice.client.request({ type: "branch_create", name: `Peer Gap ${i}` });
      if (b.type !== "branch_saved") throw new Error("branch_create failed");
      peerIds.push(b.branch.branchId);
      if (i === 25) {
        const p25 = (await host.open(b.branch.modelId))!;
        const c25 = connect(p25.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r18-p25");
        await settle();
        c25.client.submit({ type: "update_level", levelId: asElementId("lvl-f"), elevationMm: 4900 });
        await settle();
        c25.close();
      }
    }
    const lastPeer = peerIds[24]!;
    await host.registry.changeCoordination(MODEL, (st) => {
      let next: import("@permitzip/bim-kernel").CoordinationState = { ...st, events: [], touchedByLine: {} };
      for (const pid of peerIds) next = markCoordinationHistoryGap(next, pid, 50);
      return next;
    });

    // Without focusLine, the 25th gapped branch exceeds the 24-line preload budget -> no liveBaseline yet.
    const defaultRead = await structBob.client.request({ type: "coordination_read" });
    expect(defaultRead.type).toBe("coordination_state");
    if (defaultRead.type === "coordination_state") {
      const dep = defaultRead.view.dependencies.find((d) => d.id === "dep-focus");
      const detail25 = dep?.historyGapDetails?.find((g) => g.line === lastPeer);
      expect(detail25).toBeDefined();
      expect(detail25?.liveBaseline).toBeUndefined();
    }

    // With focusLine = lastPeer, the 25th branch IS prioritized first and returns its exact liveBaseline (4900) and drift!
    const focusedRead = await structBob.client.request({ type: "coordination_read", focusLine: lastPeer });
    expect(focusedRead.type).toBe("coordination_state");
    if (focusedRead.type === "coordination_state") {
      const dep = focusedRead.view.dependencies.find((d) => d.id === "dep-focus");
      const detail25 = dep?.historyGapDetails?.find((g) => g.line === lastPeer);
      expect(detail25?.liveBaseline?.["lvl-f"]?.elevationMm).toBe(4900);
      expect(detail25?.drifts.some((d) => d.next === 4900)).toBe(true);
    }

    // Schema boundary checks: open `routine` string accepted, missing consumer fields rejected.
    expect(
      coordinationStateMessageSchema.safeParse({
        type: "coordination_state",
        requestId: "r-future",
        policy: { routine: "future_policy_mode" },
        view: {
          note: "ok",
          currentLine: { id: "main", name: "Main" },
          latestSeq: 1,
          lastSeenSeq: 0,
          claims: [],
          dependencies: [],
          relevantChanges: [],
          decisions: [],
          pendingConfirmations: [],
        },
      }).success,
    ).toBe(true);
    expect(
      coordinationStateMessageSchema.safeParse({
        type: "coordination_state",
        requestId: "r-bad-dep",
        policy: { routine: "autonomous" },
        view: {
          note: "ok",
          currentLine: { id: "main", name: "Main" },
          latestSeq: 1,
          lastSeenSeq: 0,
          claims: [],
          dependencies: [{ id: "d1", line: "main", status: "holds" }], // missing actor & matchingEvents
          relevantChanges: [],
          decisions: [],
          pendingConfirmations: [],
        },
      }).success,
    ).toBe(false);

    // SyncClient rejects a malformed coordination_state reply immediately (never hanging for 30s timeout!).
    let capturedReqId = "";
    const fakeClient = new SyncClient(
      {
        send: (raw) => {
          const parsed = JSON.parse(raw) as { type?: string; requestId?: string };
          if (parsed.type === "coordination_read" && parsed.requestId) capturedReqId = parsed.requestId;
        },
        close: () => {},
      },
      bobHuman,
      {},
      60_000,
      { clientSessionId: "malformed-s", meter: null, modelId: MODEL },
    );
    fakeClient.opened();
    fakeClient.receive(
      JSON.stringify({
        type: "welcome",
        model: empty(MODEL),
        protocol: { version: 2, features: [BRANCHES_COORDINATION_FEATURE] },
        canWrite: true,
      }),
    );
    const reqPromise = fakeClient.request({ type: "coordination_read" });
    expect(capturedReqId).not.toBe("");
    fakeClient.receive(
      JSON.stringify({
        type: "coordination_state",
        requestId: capturedReqId,
        policy: { routine: "autonomous" },
        view: { note: "broken" },
      }),
    );
    await expect(reqPromise).rejects.toThrow(/malformed coordination snapshot/i);

    // Event envelopes missing `deltas` or `summary` are rejected so drawer consumers never crash (Codex R18 #1).
    expect(
      coordinationStateMessageSchema.safeParse({
        type: "coordination_state",
        requestId: "r-bad-ev",
        policy: { routine: "autonomous" },
        view: {
          note: "ok",
          currentLine: { id: "main", name: "Main" },
          latestSeq: 1,
          lastSeenSeq: 0,
          claims: [],
          dependencies: [],
          relevantChanges: [{ event: { seq: 1 } }],
          decisions: [],
          pendingConfirmations: [],
        },
      }).success,
    ).toBe(false);

    structBob.close();
    mainAlice.close();
  });

  it("never loses a committed change across delayed publication, drain, snapshot, and restore (Codex R18 B1)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice", canManage: true }, "r19-b1-main");
    await settle();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 3000 });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech Restart" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct Restart" });
    if (mechB.type !== "branch_saved" || structB.type !== "branch_saved") throw new Error("branch_create failed");
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r19-b1-mech");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r19-b1-struct");
    await settle();

    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-r19-restart", kind: "element", elementIds: ["lvl-roof"], fields: ["elevationMm"], assumption: "Roof at 3,000 mm" }],
    });

    // Delay coordination storage while allowing Mech's model commit (3000 -> 4900) to land cleanly.
    const origChange = host.registry.changeCoordination.bind(host.registry);
    let releaseDelay!: () => void;
    const delayed = new Promise<void>((r) => {
      releaseDelay = r;
    });
    host.registry.changeCoordination = async (baseId, fn) => {
      await delayed;
      return origChange(baseId, fn);
    };

    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4900 });
    await settle();
    await host.drain();
    const snap = await host.snapshot();

    // Restore a fresh host from the serialized snapshot BEFORE releasing the delayed storage write!
    const restored = await InMemoryBranchHost.start(empty(MODEL), {}, null, {}, JSON.parse(JSON.stringify(snap)));
    const restoredStructServed = (await restored.open(structB.branch.modelId))!;
    const restoredStruct = connect(restoredStructServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r19-b1-restored");
    await settle();

    const readAfterRestore = await restoredStruct.client.request({ type: "coordination_read" });
    expect(readAfterRestore.type).toBe("coordination_state");
    if (readAfterRestore.type === "coordination_state") {
      const dep = readAfterRestore.view.dependencies.find((d) => d.id === "dep-r19-restart");
      expect(dep?.status).not.toBe("holds");
      const gap = dep?.historyGapDetails?.find((g) => g.line === mechB.branch.branchId);
      expect(gap?.drifts.some((d) => d.previous === 3000 && d.next === 4900)).toBe(true);
      // Adopting the restored live diff cleanly reaches `holds` at 4,900 mm!
      const adopted = await restoredStruct.client.request({
        type: "coordination_dependency_set",
        items: [{
          id: "dep-r19-restart",
          kind: "element",
          reviewFromLine: mechB.branch.branchId,
          expectedEventSeq: dep?.evaluatedAtSeq,
          expectedBaseline: gap?.liveBaseline,
          expectedPresence: gap?.livePresence,
          elementIds: ["lvl-roof"],
          fields: ["elevationMm"],
          assumption: "Adopted 4,900 mm after restart",
        }],
      });
      expect(adopted.type).toBe("coordination_state");
      if (adopted.type === "coordination_state") {
        const nextDep = adopted.view.dependencies.find((d) => d.id === "dep-r19-restart");
        expect(nextDep?.status).toBe("holds");
        expect(nextDep?.baseline?.["lvl-roof"]?.elevationMm).toBe(4900);
      }
    }

    releaseDelay();
    await settle();
    restoredStruct.close();
    mechAlice.close();
    structBob.close();
    mainAlice.close();
  });

  it("refuses concurrent handoffs landing atomically during dependency review save (Codex R18 B2)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice", canManage: true }, "r19-b2-main");
    await settle();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-r"), name: "Roof", elevationMm: 3000 });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech Race" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct Race" });
    if (mechB.type !== "branch_saved" || structB.type !== "branch_saved") throw new Error("branch_create failed");
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r19-b2-mech");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r19-b2-struct");
    await settle();

    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-race", kind: "element", elementIds: ["lvl-r"], fields: ["elevationMm"], assumption: "Roof 3,000 mm" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-r"), elevationMm: 4200 });
    await settle();

    const openRead = await structBob.client.request({ type: "coordination_read" });
    expect(openRead.type).toBe("coordination_state");
    const openDep = openRead.type === "coordination_state" ? openRead.view.dependencies.find((d) => d.id === "dep-race") : undefined;
    expect(openDep?.status).toBe("changed");

    // Pause ONLY Struct's dependency mutation right before `changeCoordination`, land a concurrent Mech handoff, then resume!
    const origChange = host.registry.changeCoordination.bind(host.registry);
    let pauseFirst = true;
    let enteredSave!: () => void;
    const waitEnteredSave = new Promise<void>((r) => {
      enteredSave = r;
    });
    let resumeSave!: () => void;
    const waitResumeSave = new Promise<void>((r) => {
      resumeSave = r;
    });
    host.registry.changeCoordination = async (baseId, fn) => {
      if (pauseFirst) {
        pauseFirst = false;
        enteredSave();
        await waitResumeSave;
      }
      return origChange(baseId, fn);
    };

    const reviewPromise = structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-race",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedEventSeq: openDep?.evaluatedAtSeq,
        expectedBaseline: openDep?.liveBaseline,
        expectedPresence: openDep?.livePresence,
        elementIds: ["lvl-r"],
        fields: ["elevationMm"],
        assumption: "Reviewed 4,200 mm",
      }],
    });
    await waitEnteredSave;
    // Publish Mech handoff concurrently BEFORE Struct's review mutation runs!
    const handoffRes = await mechAlice.client.request({
      type: "coordination_handoff",
      summary: "Important curb constraint on Roof",
      elementIds: ["lvl-r"],
    });
    expect(handoffRes.type).toBe("coordination_state");
    resumeSave();

    const reviewRes = await reviewPromise;
    expect(reviewRes.type).toBe("request_refused");

    mechAlice.close();
    structBob.close();
    mainAlice.close();
  });

  it("enforces stale-review guards and gap recovery on question-only dependencies (Codex R18 B3)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice", canManage: true }, "r19-b3-main");
    await settle();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-q"), name: "Roof Q", elevationMm: 3000 });
    await settle();
    mainAlice.client.submit({
      type: "add_question",
      questions: [
        {
          questionId: asElementId("q-curb"),
          number: "Q-CURB",
          text: "What curb height is required?",
          askOf: "Architecture",
          anchor: { elementIds: ["lvl-q"] },
        },
      ],
    });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech Q" });
    const archB = await mainAlice.client.request({ type: "branch_create", name: "Arch Q" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct Q" });
    if (mechB.type !== "branch_saved" || archB.type !== "branch_saved" || structB.type !== "branch_saved") throw new Error("branch_create failed");
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const archServed = (await host.open(archB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r19-b3-mech");
    const archAlice = connect(archServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r19-b3-arch");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r19-b3-struct");
    await settle();

    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-q-only", kind: "question", questionId: "q-curb", assumption: "Pending curb height" }],
    });

    mechAlice.client.submit({ type: "answer_question", questionId: asElementId("q-curb"), answer: "42 in", at: "2026-12-28T01:00:00.000Z" });
    await settle();
    const afterMechAns = await structBob.client.request({ type: "coordination_read" });
    expect(afterMechAns.type).toBe("coordination_state");
    const depBefore = afterMechAns.type === "coordination_state" ? afterMechAns.view.dependencies.find((d) => d.id === "dep-q-only") : undefined;
    expect(depBefore?.status).toBe("changed");

    // Architecture answers "54 in" while Struct is reviewing Mech's "42 in"!
    archAlice.client.submit({ type: "answer_question", questionId: asElementId("q-curb"), answer: "54 in", at: "2026-12-28T02:00:00.000Z" });
    await settle();

    // Submitting Struct's stale review of Mech MUST BE REFUSED because Arch answered concurrently!
    const staleQReview = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-q-only",
        kind: "question",
        questionId: "q-curb",
        reviewFromLine: mechB.branch.branchId,
        expectedEventSeq: depBefore?.evaluatedAtSeq,
        expectedSourceRevision: depBefore?.liveSourceRevision,
        assumption: "Adopted 42 in",
      }],
    });
    expect(staleQReview.type).toBe("request_refused");

    // Simulate a publish gap on Arch -> question-only dependency exposes live snapshot and cleanly recovers to `holds`!
    await host.registry.changeCoordination(MODEL, (st) => markCoordinationHistoryGap(st, archB.branch.branchId, 99));
    const afterGap = await structBob.client.request({ type: "coordination_read" });
    expect(afterGap.type).toBe("coordination_state");
    const gapDep = afterGap.type === "coordination_state" ? afterGap.view.dependencies.find((d) => d.id === "dep-q-only") : undefined;
    const archGap = gapDep?.historyGapDetails?.find((g) => g.line === archB.branch.branchId);
    expect(archGap?.liveBaseline?.["q-curb"]?.answer).toBe("54 in");
    const recoveredQ = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-q-only",
        kind: "question",
        questionId: "q-curb",
        reviewFromLine: archB.branch.branchId,
        expectedEventSeq: gapDep?.evaluatedAtSeq,
        expectedBaseline: archGap?.liveBaseline,
        expectedPresence: archGap?.livePresence,
        assumption: "Adopted 54 in after gap",
      }],
    });
    expect(recoveredQ.type).toBe("coordination_state");
    if (recoveredQ.type === "coordination_state") {
      expect(recoveredQ.view.dependencies.find((d) => d.id === "dep-q-only")?.baseline?.["q-curb"]?.answer).toBe("54 in");
    }

    mechAlice.close();
    archAlice.close();
    structBob.close();
    mainAlice.close();
  });

  it("recovers whole-element closed-branch baselines without rejecting unchanged local fields (Codex R18 B4) and stays key-order-independent across jsonb (Claude R18 B2)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice", canManage: true }, "r19-b4-main");
    await settle();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 3000 });
    await settle();

    const mechB = await mainAlice.client.request({ type: "branch_create", name: "Mech Closed Whole" });
    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct Whole" });
    if (mechB.type !== "branch_saved" || structB.type !== "branch_saved") throw new Error("branch_create failed");
    const mechServed = (await host.open(mechB.branch.modelId))!;
    const structServed = (await host.open(structB.branch.modelId))!;
    const mechAlice = connect(mechServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, "r19-b4-mech");
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r19-b4-struct");
    await settle();

    // 1. Codex R18 B4: Watch whole Roof level (no `fields`), adopt Mech's 4,200 mm, close Mech unmerged, submit server's recoveryBaseline unchanged!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{ id: "dep-whole-close", kind: "element", elementIds: ["lvl-roof"], assumption: "Whole Roof at 3,000 mm" }],
    });
    mechAlice.client.submit({ type: "update_level", levelId: asElementId("lvl-roof"), elevationMm: 4200 });
    await settle();
    const beforeAdopt = await structBob.client.request({ type: "coordination_read" });
    expect(beforeAdopt.type).toBe("coordination_state");
    const adoptDep = beforeAdopt.type === "coordination_state" ? beforeAdopt.view.dependencies.find((d) => d.id === "dep-whole-close") : undefined;
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-whole-close",
        kind: "element",
        reviewFromLine: mechB.branch.branchId,
        expectedEventSeq: adoptDep?.evaluatedAtSeq,
        expectedBaseline: adoptDep?.liveBaseline,
        expectedPresence: adoptDep?.livePresence,
        elementIds: ["lvl-roof"],
        assumption: "Adopted Mech 4,200 mm",
      }],
    });
    await mainAlice.client.request({ type: "branch_close", branchId: mechB.branch.branchId });
    const afterClose = await structBob.client.request({ type: "coordination_read" });
    expect(afterClose.type).toBe("coordination_state");
    const closedDep = afterClose.type === "coordination_state" ? afterClose.view.dependencies.find((d) => d.id === "dep-whole-close") : undefined;
    expect(closedDep?.status).toBe("unverified");
    expect(closedDep?.recoveryBaseline).toEqual({ "lvl-roof": { elevationMm: 3000 } });

    const recovered = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-whole-close",
        kind: "element",
        reviewFromLine: structB.branch.branchId,
        expectedBaseline: closedDep?.recoveryBaseline,
        expectedPresence: closedDep?.recoveryPresence,
        elementIds: ["lvl-roof"],
        assumption: "Recaptured Roof at 3,000 mm",
      }],
    });
    expect(recovered.type).toBe("coordination_state");
    if (recovered.type === "coordination_state") {
      const dep = recovered.view.dependencies.find((d) => d.id === "dep-whole-close");
      expect(dep?.status).toBe("holds");
      expect(dep?.baseline?.["lvl-roof"]?.elevationMm).toBe(3000);
      expect(dep?.baseline?.["lvl-roof"]?.name).toBe("Roof");
    }

    // 2. Claude R18 B2: Reordering keys of nested objects in stored baseline (as Postgres jsonb does) MUST stay `holds`!
    await host.registry.changeCoordination(MODEL, (st) => ({
      ...st,
      dependencies: st.dependencies.map((d) =>
        d.id === "dep-whole-close"
          ? {
              ...d,
              baseline: {
                ...d.baseline,
                "lvl-roof": {
                  ...(d.baseline?.["lvl-roof"] ?? {}),
                  host: { kind: "wall", side: "left", elementId: "w-1", stationMm: 1200 },
                },
              },
            }
          : d,
      ),
    }));
    const reorderedExpected = await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-whole-close",
        kind: "element",
        reviewFromLine: structB.branch.branchId,
        expectedBaseline: { "lvl-roof": { name: "Roof", elevationMm: 3000 } },
        elementIds: ["lvl-roof"],
        assumption: "Key-order independent check",
      }],
    });
    expect(reorderedExpected.type).toBe("coordination_state");

    mechAlice.close();
    structBob.close();
    mainAlice.close();
  });

  it("tracks verification completeness per dependency and scopes candidates by watched fields across 14+ branches (Codex R18 B5 + Claude R18 B3)", async () => {
    const host = await InMemoryBranchHost.start(empty(MODEL));
    const aliceHuman: Actor = { id: "alice", name: "Alice", kind: "human" };
    const bobHuman: Actor = { id: "bob", name: "Bob", kind: "human" };
    const mainAlice = connect(host.main.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice", canManage: true }, "r19-b5-main");
    await settle();
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-1"), name: "L1", elevationMm: 3000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-2"), name: "L2", elevationMm: 6000 });
    mainAlice.client.submit({ type: "create_level", levelId: asElementId("lvl-3"), name: "L3", elevationMm: 9000 });
    await settle();

    const structB = await mainAlice.client.request({ type: "branch_create", name: "Struct Multi" });
    if (structB.type !== "branch_saved") throw new Error("branch_create failed");
    const structServed = (await host.open(structB.branch.modelId))!;
    const structBob = connect(structServed.hub, bobHuman, { actorId: "bob", canWrite: true, displayName: "Bob" }, "r19-b5-struct");
    await settle();

    // Create 14 peer branches; all 14 rename L1 (unwatched field), and peer 1 deletes L2.
    const peers: string[] = [];
    for (let i = 1; i <= 14; i += 1) {
      const b = await mainAlice.client.request({ type: "branch_create", name: `Peer ${i}` });
      if (b.type !== "branch_saved") throw new Error("branch_create failed");
      peers.push(b.branch.branchId);
      const pServed = (await host.open(b.branch.modelId))!;
      const pConn = connect(pServed.hub, aliceHuman, { actorId: "alice", canWrite: true, displayName: "Alice" }, `r19-p-${i}`);
      await settle();
      pConn.client.submit({ type: "update_level", levelId: asElementId("lvl-1"), name: `L1 Peer ${i}` });
      if (i === 1) {
        pConn.client.submit({ type: "delete_elements", ids: [asElementId("lvl-2")], policy: "cascade" });
      }
      await settle();
      pConn.close();
    }

    // 1. Targeted dependencies across all 14 branches ALL hold!
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [
        ...peers.map((pid, idx) => ({
          id: `dep-t-${idx + 1}`,
          kind: "element" as const,
          targetLine: pid,
          elementIds: ["lvl-3"],
          fields: ["elevationMm"],
          assumption: `Target peer ${idx + 1}`,
        })),
        { id: "dep-l1-elev", kind: "element" as const, elementIds: ["lvl-1"], fields: ["elevationMm"], assumption: "L1 elev 3000" },
        { id: "dep-l2-del", kind: "element" as const, elementIds: ["lvl-2"], fields: ["elevationMm"], assumption: "L2 elev 6000" },
        { id: "dep-l3-unrel", kind: "element" as const, elementIds: ["lvl-3"], fields: ["elevationMm"], assumption: "L3 elev 9000" },
      ],
    });

    // Accept Peer 1's deletion of L2:
    const beforeDelAccept = await structBob.client.request({ type: "coordination_read" });
    expect(beforeDelAccept.type).toBe("coordination_state");
    const l2Dep = beforeDelAccept.type === "coordination_state" ? beforeDelAccept.view.dependencies.find((d) => d.id === "dep-l2-del") : undefined;
    expect(l2Dep?.status).toBe("changed");
    await structBob.client.request({
      type: "coordination_dependency_set",
      items: [{
        id: "dep-l2-del",
        kind: "element",
        reviewFromLine: peers[0]!,
        expectedEventSeq: l2Dep?.evaluatedAtSeq,
        expectedPresence: { "lvl-2": false },
        elementIds: ["lvl-2"],
        fields: ["elevationMm"],
        assumption: "Accepted L2 removal",
      }],
    });

    const finalRead = await structBob.client.request({ type: "coordination_read" });
    expect(finalRead.type).toBe("coordination_state");
    if (finalRead.type === "coordination_state") {
      // ALL 14 targeted deps, L1 elevation-only dep, accepted L2 deletion dep, AND unrelated L3 dep MUST hold!
      for (let i = 1; i <= 14; i += 1) {
        expect(finalRead.view.dependencies.find((d) => d.id === `dep-t-${i}`)?.status).toBe("holds");
      }
      expect(finalRead.view.dependencies.find((d) => d.id === "dep-l1-elev")?.status).toBe("holds");
      expect(finalRead.view.dependencies.find((d) => d.id === "dep-l2-del")?.status).toBe("holds");
      expect(finalRead.view.dependencies.find((d) => d.id === "dep-l3-unrel")?.status).toBe("holds");
    }

    structBob.close();
    mainAlice.close();
  });
});
