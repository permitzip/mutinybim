// SPDX-License-Identifier: Apache-2.0
import {
  DEFAULT_SETTINGS,
  MAIN_LINE_ID,
  acknowledgeCoordinationSeq,
  appendCoordinationEvents,
  asElementId,
  buildCoordinationView,
  captureElementBaseline,
  claimsOverlap,
  confirmCoordinationDecision,
  coordinationPolicyOf,
  diffElementsForCoordination,
  EMPTY_COORDINATION_STATE,
  evaluateCoordinationForEdit,
  exampleRooftopUnit,
  executeCommand,
  parseCoordinationStateStrict,
  proposeCoordinationDecision,
  readCoordinationState,
  removeCoordinationClaim,
  sameCoordinationOwner,
  upsertCoordinationClaim,
  upsertCoordinationDependencies,
  type CoordinationActor,
  type ModelState,
} from "@permitzip/bim-kernel";

const NOW = Date.parse("2026-12-28T12:00:00.000Z");
const seqId = () => {
  let n = 0;
  return () => `id-${++n}`;
};

const human = (personId: string, name: string): CoordinationActor => ({ personId, personName: name, kind: "human", name });
const agent = (personId: string, personName: string, agentId: string, name: string): CoordinationActor => ({
  personId,
  personName,
  kind: "agent",
  agentId,
  name,
});

const emptyModel = (modelId = "site-1"): ModelState => ({
  modelId,
  revision: 0 as ModelState["revision"],
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
});

describe("cross-branch coordination model (#2793)", () => {
  it("keeps human ownership stable across display-name changes, allows multiple claims per branch, preserves scope, and refuses ID hijacking", () => {
    const anaBefore = human("user-1", "Ana Rivera");
    const anaRenamed = human("user-1", "Ana Chen");
    const anaAgentA = agent("user-1", "Ana Chen", "agent-a", "Agent A");
    const anaAgentB = agent("user-1", "Ana Chen", "agent-b", "Agent B");
    const bob = human("user-2", "Bob");

    expect(sameCoordinationOwner(anaBefore, anaRenamed)).toBe(true);
    expect(sameCoordinationOwner(anaBefore, anaAgentA)).toBe(false);
    expect(sameCoordinationOwner(anaAgentA, anaAgentB)).toBe(false);

    const id = seqId();
    const first = upsertCoordinationClaim(
      EMPTY_COORDINATION_STATE,
      { line: "b1", actor: anaBefore, title: "Roof support study", scope: { disciplines: ["structure"], areas: ["Roof"] } },
      NOW,
      id,
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // Pausing by explicit id without resending scope preserves the existing scope.
    const paused = upsertCoordinationClaim(
      first.state,
      { id: first.claim.id, line: "b1", actor: anaRenamed, title: "Roof support study", status: "paused" },
      NOW + 1000,
      id,
    );
    expect(paused.ok).toBe(true);
    if (!paused.ok) return;
    expect(paused.state.claims).toHaveLength(1);
    expect(paused.claim.scope.areas).toEqual(["Roof"]);

    // Adding a second distinct claim on the same branch does NOT silently clobber the first.
    const second = upsertCoordinationClaim(
      paused.state,
      { line: "b1", actor: anaRenamed, title: "Mezzanine bracing", scope: { disciplines: ["structure"], areas: ["Mezzanine"] } },
      NOW + 2000,
      id,
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.state.claims).toHaveLength(2);

    // Another owner or another branch reusing Ana's claim ID is refused (B3).
    const hijack = upsertCoordinationClaim(
      second.state,
      { id: first.claim.id, line: "b2", actor: bob, title: "Hijacked claim" },
      NOW + 3000,
      id,
    );
    expect(hijack.ok).toBe(false);
    const badRemove = removeCoordinationClaim(second.state, "b2", bob, first.claim.id);
    expect(badRemove.ok).toBe(false);

    const removed = removeCoordinationClaim(second.state, "b1", anaRenamed);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.removed).toBe(2);
    expect(removed.state.claims).toHaveLength(0);
  });

  it("first claimant leads on overlapping scope, promotes next supporter on release, and detects realistic duplicate variants (AC1, B6)", () => {
    const id = seqId();
    const sam = agent("sam", "Sam", "claude", "Claude");
    const alex = agent("alex", "Alex", "codex", "Codex");
    const jo = agent("jo", "Jo", "gemini", "Gemini");

    // Documented example: excludes ["roof framing"] must NOT exclude area "Roof" by substring!
    const exA = { title: "Rooftop mechanical equipment", scope: { disciplines: ["mechanical"], areas: ["Roof"], excludes: ["roof framing"] } };
    const exB = { title: "Rooftop mechanical equipment", scope: { disciplines: ["mechanical"], areas: ["Roof"], excludes: ["roof framing"] } };
    expect(claimsOverlap(exA, exB).overlaps).toBe(true);

    // Discipline aliases ("structure" vs "structural"), area compounds ("Roof" vs "Rooftop"), whole-building vs area, and title-only claims all overlap.
    expect(claimsOverlap(
      { title: "Roof steel", scope: { disciplines: ["structure"], areas: ["Roof"] } },
      { title: "Roof steel", scope: { disciplines: ["structural"], areas: ["Rooftop"] } },
    ).overlaps).toBe(true);
    expect(claimsOverlap(
      { title: "Mechanical systems", scope: { disciplines: ["mechanical"] } },
      { title: "Roof mechanical", scope: { disciplines: ["mechanical"], areas: ["Roof"] } },
    ).overlaps).toBe(true);
    expect(claimsOverlap(
      { title: "RTU-3 structural support", scope: { disciplines: ["structure"], areas: ["Roof"] } },
      { title: "RTU-3 structural support", scope: {} },
    ).overlaps).toBe(true);
    // Distinct numbered levels do NOT collide.
    expect(claimsOverlap(
      { title: "Floor layout", scope: { disciplines: ["architecture"], areas: ["Level 1"] } },
      { title: "Floor layout", scope: { disciplines: ["architecture"], areas: ["Level 2"] } },
    ).overlaps).toBe(false);

    const first = upsertCoordinationClaim(
      EMPTY_COORDINATION_STATE,
      { line: "b-struct", actor: sam, title: "Roof framing", scope: { disciplines: ["structure"], areas: ["roof"] } },
      NOW,
      id,
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.claim.role).toBe("lead");
    expect(first.overlaps).toHaveLength(0);

    // Second agent claims overlapping scope: Sam remains lead, Alex is marked supporting with leadClaimId.
    const second = upsertCoordinationClaim(
      first.state,
      { line: "b-mech", actor: alex, title: "Roof framing supports", scope: { disciplines: ["structural"], areas: ["rooftop"] } },
      NOW + 5_000,
      id,
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.overlaps).toHaveLength(1);
    expect(second.overlaps[0]?.claim.id).toBe(first.claim.id);
    expect(second.claim.role).toBe("supporting");
    expect(second.claim.leadClaimId).toBe(first.claim.id);

    // Third agent develops an intentional alternative: role stays "alternative" linked to Sam's lead.
    const alt = upsertCoordinationClaim(
      second.state,
      { line: "b-alt", actor: jo, title: "Steel truss roof framing alternative", role: "alternative", scope: { disciplines: ["structure"], areas: ["roof"] } },
      NOW + 10_000,
      id,
    );
    expect(alt.ok).toBe(true);
    if (!alt.ok) return;
    expect(alt.claim.role).toBe("alternative");
    expect(alt.claim.leadClaimId).toBe(first.claim.id);

    // Releasing Sam's lead promotes Alex (earliest supporter) to lead and repoints Jo's leadClaimId.
    const released = removeCoordinationClaim(alt.state, "b-struct", sam, first.claim.id);
    expect(released.ok).toBe(true);
    if (!released.ok) return;
    const promotedAlex = released.state.claims.find((c) => c.id === second.claim.id);
    const updatedJo = released.state.claims.find((c) => c.id === alt.claim.id);
    expect(promotedAlex?.role).toBe("lead");
    expect(promotedAlex?.leadClaimId).toBeUndefined();
    expect(updatedJo?.leadClaimId).toBe(second.claim.id);
  });

  it("divides interior and exterior work without false overlap (AC2)", () => {
    const interior = { title: "Interior domestic water", scope: { disciplines: ["water"], areas: ["interior"], excludes: ["exterior"] } };
    const exterior = { title: "Exterior site domestic water", scope: { disciplines: ["water"], areas: ["exterior"], excludes: ["interior"] } };
    expect(claimsOverlap(interior, exterior).overlaps).toBe(false);
  });

  it("emits real weight and voltage deltas on equipment replacement (set_part_type) and handles baselines, refresh, caps, handoffs, untracked deps, and per-event ack (AC3, AC4, AC6, B7, B9)", () => {
    const id = seqId();
    const sam = agent("sam", "Sam", "claude", "Claude");
    const alex = agent("alex", "Alex", "codex", "Codex");
    const unrelated = agent("pat", "Pat", "other", "Other");

    // Seed a real RTU with two distinct part types (10,800 lb / 208 V vs 12,400 lb / 480 V) and swap with real `set_part_type`!
    let model = emptyModel("campus-1");
    const rtuDef = exampleRooftopUnit();
    const setup: Parameters<typeof executeCommand>[1][] = [
      { type: "create_level", levelId: asElementId("roof"), name: "Roof", elevationMm: 9000 },
      {
        type: "place_part",
        partId: asElementId("rtu-3"),
        typeId: "rtu-type-light",
        partType: { ...rtuDef, typeName: "RTU 10.8k", typeValues: { ...rtuDef.typeValues, weight: 10800, voltage: 208 } },
        levelId: asElementId("roof"),
        position: { x: 1000, y: 2000 },
        mark: "RTU-3",
        values: {},
      },
      {
        type: "place_part",
        partId: asElementId("rtu-seed-heavy"),
        typeId: "rtu-type-heavy",
        partType: { ...rtuDef, typeName: "RTU 12.4k", typeValues: { ...rtuDef.typeValues, weight: 12400, voltage: 480 } },
        levelId: asElementId("roof"),
        position: { x: 9000, y: 2000 },
        mark: "RTU-SEED",
        values: {},
      },
    ];
    for (const cmd of setup) {
      const r = executeCommand(model, cmd);
      expect(r.ok).toBe(true);
      if (r.ok) model = r.model;
    }
    const beforeModel = model;
    const swapRes = executeCommand(beforeModel, { type: "set_part_type", partIds: [asElementId("rtu-3")], typeId: "rtu-type-heavy" });
    expect(swapRes.ok).toBe(true);
    if (!swapRes.ok) return;
    const afterModel = { ...swapRes.model, revision: (beforeModel.revision + 1) as ModelState["revision"] };

    const c1 = upsertCoordinationClaim(
      EMPTY_COORDINATION_STATE,
      { line: "b-struct", actor: sam, title: "Roof framing", scope: { disciplines: ["structure"], areas: ["Roof"] } },
      NOW,
      id,
    );
    expect(c1.ok).toBe(true);
    if (!c1.ok) return;
    let state = c1.state;
    const baseline = captureElementBaseline(beforeModel, ["rtu-3"], ["weight", "voltage"]);
    expect(baseline["rtu-3"]?.weight).toBe(10800);
    expect(baseline["rtu-3"]?.voltage).toBe(208);

    const depRes = upsertCoordinationDependencies(
      state,
      {
        line: "b-struct",
        actor: sam,
        items: [
          {
            origin: "declared",
            kind: "element",
            elementIds: ["rtu-3"],
            fields: ["weight", "voltage"],
            assumption: "Support beams sized for RTU-3 at 10,800 lb",
            baseline,
            baselineRevision: beforeModel.revision,
          },
          {
            origin: "declared",
            kind: "assumption",
            assumption: "Owner will finalize roof screen color before CD",
          },
        ],
      },
      NOW + 1_000,
      id,
    );
    expect(depRes.ok).toBe(true);
    if (!depRes.ok) return;
    state = depRes.state;

    // Another owner trying to overwrite Sam's dependency by ID is refused.
    const depHijack = upsertCoordinationDependencies(
      state,
      { line: "b-mech", actor: alex, items: [{ id: depRes.saved[0]!.id, origin: "declared", kind: "element", assumption: "Hijacked" }] },
      NOW + 1_200,
      id,
    );
    expect(depHijack.ok).toBe(false);

    // Pat works on an unrelated basement assignment.
    const cPat = upsertCoordinationClaim(
      state,
      { line: "b-unrelated", actor: unrelated, title: "Basement storage layout", scope: { disciplines: ["architecture"], areas: ["Basement"] } },
      NOW + 1_500,
      id,
    );
    if (cPat.ok) state = cPat.state;

    // 30-element commit with rtu-3 at index 29: watchedElementIds ensures rtu-3 is NEVER dropped by the 24-event cap!
    const noisyIds = Array.from({ length: 29 }, (_, i) => `lvl-extra-${i}`);
    let bigBefore = beforeModel;
    let bigAfter = afterModel;
    for (const lid of noisyIds) {
      const r1 = executeCommand(bigBefore, { type: "create_level", levelId: asElementId(lid), name: `Zone ${lid}`, elevationMm: 100 });
      if (r1.ok) bigBefore = r1.model;
      const r2 = executeCommand(bigAfter, { type: "create_level", levelId: asElementId(lid), name: `Zone ${lid}`, elevationMm: 200 });
      if (r2.ok) bigAfter = r2.model;
    }
    const events = diffElementsForCoordination({
      before: bigBefore,
      after: bigAfter,
      changedIds: [...noisyIds, "rtu-3"],
      removedIds: [],
      sourceLine: "b-mech",
      sourceBranchName: "Mechanical",
      sourceRevision: 2,
      actor: alex,
      at: new Date(NOW + 10_000).toISOString(),
      newEventId: id,
      watchedElementIds: new Set(["rtu-3"]),
    });
    const rtuEv = events.find((e) => e.elementId === "rtu-3");
    expect(rtuEv).toBeDefined();
    expect(rtuEv?.deltas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: "typeValues.weight", unit: "lb", previous: 10800, next: 12400 }),
        expect.objectContaining({ field: "typeValues.voltage", unit: "V", previous: 208, next: 480 }),
      ]),
    );
    state = appendCoordinationEvents(state, events).state;

    // Idempotent duplicate commit replay does not duplicate events.
    const dupAppend = appendCoordinationEvents(state, events);
    expect(dupAppend.added).toHaveLength(0);

    // Even after 520 unrelated events roll through, watched RTU-3 alert is preserved AND live baseline comparison catches drift!
    const filler = Array.from({ length: 520 }, (_, i) => ({
      id: `filler-${i}`,
      sourceLine: "b-mech",
      sourceBranchName: "Mechanical",
      sourceRevision: 10 + i,
      actor: alex,
      at: new Date(NOW + 20_000 + i * 1000).toISOString(),
      kind: "element_changed" as const,
      elementId: `unrelated-${i}`,
      deltas: [{ field: "mark", previous: "A", next: `B${i}` }],
      summary: `Unrelated ${i}`,
    }));
    state = appendCoordinationEvents(state, filler).state;

    // Multi-element handoff where watched id is second in elementIds still matches!
    state = appendCoordinationEvents(state, [
      {
        id: "ev-handoff-multi",
        sourceLine: "b-mech",
        sourceBranchName: "Mechanical",
        sourceRevision: 600,
        actor: alex,
        at: new Date(NOW + 900_000).toISOString(),
        kind: "handoff_note",
        elementId: "other-unit",
        connectedIds: ["other-unit", "rtu-3"],
        deltas: [],
        summary: "Updated curb layout for other-unit and RTU-3",
      },
    ]).state;

    const readable = new Map<string, string>([
      [MAIN_LINE_ID, "Main"],
      ["b-mech", "Mechanical"],
      ["b-struct", "Structural"],
      ["b-unrelated", "Basement"],
    ]);

    const samView = buildCoordinationView(state, {
      line: "b-struct",
      lineName: "Structural",
      actor: sam,
      readableLines: readable,
      readLiveBaseline: (lineId, elIds, fields) => (lineId === "b-mech" ? captureElementBaseline(afterModel, elIds, fields) : undefined),
      nowMs: NOW + 5 * 86_400_000,
    });
    const elDep = samView.dependencies.find((d) => d.kind === "element");
    const plainDep = samView.dependencies.find((d) => d.kind === "assumption");
    expect(elDep?.status).toBe("changed");
    expect(elDep?.baselineDrifts).toEqual(expect.arrayContaining([expect.objectContaining({ previous: 10800, next: 12400 })]));
    expect(plainDep?.status).toBe("untracked");
    expect(samView.relevantChanges.length).toBeGreaterThanOrEqual(2);

    // Pat on the unrelated branch receives ZERO relevant changes.
    const patView = buildCoordinationView(state, { line: "b-unrelated", lineName: "Basement", actor: unrelated, readableLines: readable, nowMs: NOW + 5 * 86_400_000 });
    expect(patView.relevantChanges).toHaveLength(0);

    // Per-event ack (B9): marking ONLY the newest unseen event leaves older unseen events still unseen!
    const newestSeq = samView.relevantChanges[0]!.event.seq;
    const totalUnseenBefore = samView.relevantChanges.filter((r) => r.unseen).length;
    state = acknowledgeCoordinationSeq(state, "b-struct", sam, { eventSeq: newestSeq }, NOW + 5 * 86_400_000);
    const samAfterSingleAck = buildCoordinationView(state, { line: "b-struct", lineName: "Structural", actor: sam, readableLines: readable, nowMs: NOW + 5 * 86_400_000 + 1000 });
    expect(samAfterSingleAck.relevantChanges.filter((r) => r.unseen).length).toBe(totalUnseenBefore - 1);
    expect(samAfterSingleAck.relevantChanges.find((r) => r.event.seq === newestSeq)?.unseen).toBe(false);

    // Refreshing the dependency with the new baseline cleanly clears status back to "holds" (B7)!
    const refreshed = upsertCoordinationDependencies(
      state,
      {
        line: "b-struct",
        actor: sam,
        items: [
          {
            id: elDep!.id,
            origin: "declared",
            kind: "element",
            elementIds: ["rtu-3"],
            fields: ["weight", "voltage"],
            assumption: "Support beams re-checked for RTU-3 at 12,400 lb",
            baseline: captureElementBaseline(afterModel, ["rtu-3"], ["weight", "voltage"]),
            baselineRevision: afterModel.revision,
          },
        ],
      },
      NOW + 5 * 86_400_000 + 2000,
      id,
    );
    expect(refreshed.ok).toBe(true);
    if (!refreshed.ok) return;
    const afterRefresh = buildCoordinationView(refreshed.state, {
      line: "b-struct",
      lineName: "Structural",
      actor: sam,
      readableLines: readable,
      readLiveBaseline: (lineId, elIds, fields) => (lineId === "b-mech" ? captureElementBaseline(afterModel, elIds, fields) : undefined),
      nowMs: NOW + 5 * 86_400_000 + 3000,
    });
    expect(afterRefresh.dependencies.find((d) => d.id === elDep!.id)?.status).toBe("holds");

    // evaluateCoordinationForEdit suggests impact without scanning connections linearly.
    const mechView = buildCoordinationView(state, { line: "b-mech", lineName: "Mechanical", actor: alex, readableLines: readable, nowMs: NOW + 20_000 });
    const evalEdit = evaluateCoordinationForEdit({ view: mechView, model: afterModel, touchedIds: ["rtu-3"] });
    expect(evalEdit.suggestedImpacts.some((s) => s.claim.line === "b-struct")).toBe(true);
  });

  it("enforces decision immutability, controlling-person canConfirm, restricted redaction, and private questionLine event filtering (AC5, AC10, B1, B3, B4)", () => {
    const id = seqId();
    const alexAgent = agent("alex", "Alex", "codex", "Codex");
    const alexHuman = human("alex", "Alex");
    const samHuman = human("sam", "Sam");

    const proposed = proposeCoordinationDecision(
      EMPTY_COORDINATION_STATE,
      {
        id: "dec-curb-1",
        line: "b-mech",
        questionId: "q-curb",
        questionLine: "b-private-q",
        questionText: "Confirm private roof curb height?",
        title: "RTU-3 curb height",
        decision: "Use 18 in. insulated roof curb per meeting minutes.",
        source: { kind: "meeting", title: "Owner OAC Minutes #4", ref: "doc://private/oac-4", excerpt: "Owner approved 18 in. curb height.", restricted: true },
        affectsDisciplines: ["structure"],
        actor: alexAgent,
      },
      NOW,
      id,
    );
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;

    // Non-controlling human editor (canManage: false) must see canConfirm: false (B1).
    const allReadable = new Map<string, string>([
      [MAIN_LINE_ID, "Main"],
      ["b-mech", "Mechanical"],
      ["b-private-q", "Private Q Branch"],
      ["b-struct", "Structural"],
    ]);
    const samPendingView = buildCoordinationView(proposed.state, {
      line: "b-struct",
      lineName: "Structural",
      actor: samHuman,
      readableLines: allReadable,
      canViewRestrictedSources: false,
    });
    expect(samPendingView.decisions[0]?.canConfirm).toBe(false);
    expect(samPendingView.decisions[0]?.sourceRedacted).toBe(true);

    const confirmed = confirmCoordinationDecision(
      proposed.state,
      { decisionId: proposed.decision.id, outcome: "confirmed", actor: alexHuman, note: "Confirmed from OAC #4", shareSource: false },
      NOW + 5000,
      id,
    );
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;

    // Confirmed decisions are immutable: re-proposing with the same ID MUST fail (B3).
    const overwriteAttempt = proposeCoordinationDecision(
      confirmed.state,
      {
        id: "dec-curb-1",
        line: "b-mech",
        title: "Overwritten decision",
        decision: "Reverted to 12 in.",
        source: { kind: "other", title: "Fake" },
        actor: alexAgent,
      },
      NOW + 6000,
      id,
    );
    expect(overwriteAttempt.ok).toBe(false);

    // Reader who can read b-mech but NOT b-private-q sees NEITHER the decision NOR its decision_confirmed event (B4)!
    const withoutPrivateQ = new Map<string, string>([
      [MAIN_LINE_ID, "Main"],
      ["b-mech", "Mechanical"],
      ["b-struct", "Structural"],
    ]);
    const filteredView = buildCoordinationView(confirmed.state, {
      line: "b-struct",
      lineName: "Structural",
      actor: samHuman,
      readableLines: withoutPrivateQ,
      canViewRestrictedSources: false,
    });
    expect(filteredView.decisions).toHaveLength(0);
    expect(filteredView.relevantChanges).toHaveLength(0);
  });

  it("refuses null, damaged or future-version payloads on strict parse and enforces Main-only set_coordination_policy (B10 / Codex #8)", () => {
    expect(parseCoordinationStateStrict(null).ok).toBe(false);
    expect(parseCoordinationStateStrict(undefined).ok).toBe(true);

    const strictBroken = parseCoordinationStateStrict({ version: 1, nextSeq: 3, claims: [{ broken: true }], dependencies: [], events: [], decisions: [], cursors: [] });
    expect(strictBroken.ok).toBe(false);

    const strictV2 = parseCoordinationStateStrict({ version: 2, nextSeq: 1, claims: [], dependencies: [], events: [], decisions: [], cursors: [] });
    expect(strictV2.ok).toBe(false);

    const { state, dropped, unknownVersion } = readCoordinationState({ version: 2, nextSeq: 1, claims: [], dependencies: [], events: [], decisions: [], cursors: [] });
    expect(dropped).toBe(1);
    expect(unknownVersion).toBe(true);
    expect(state.claims).toEqual([]);

    // Codex #7: Moving an older Roof lead into an already-claimed Basement scope demotes it so duplicate leads never exist.
    const alex = agent("alex", "Alex", "a-1", "Alex Agent");
    const sam = agent("sam", "Sam", "a-2", "Sam Agent");
    let st = EMPTY_COORDINATION_STATE;
    const rRoof = upsertCoordinationClaim(st, { line: "b1", actor: alex, title: "Roof mech", scope: { disciplines: ["mechanical"], areas: ["Roof"] } }, NOW, () => "c-roof");
    expect(rRoof.ok).toBe(true);
    if (!rRoof.ok) return;
    st = rRoof.state;
    const rBase = upsertCoordinationClaim(st, { line: "b2", actor: sam, title: "Basement mech", scope: { disciplines: ["mechanical"], areas: ["Basement"] } }, NOW + 1000, () => "c-base");
    expect(rBase.ok).toBe(true);
    if (!rBase.ok) return;
    st = rBase.state;
    const moved = upsertCoordinationClaim(st, { id: "c-roof", line: "b1", actor: alex, title: "Basement mech", scope: { disciplines: ["mechanical"], areas: ["Basement"] } }, NOW + 2000, () => "unused");
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const basementLeads = moved.state.claims.filter((c) => c.role === "lead" && c.scope.areas?.includes("Basement"));
    expect(basementLeads).toHaveLength(1);
    expect(basementLeads[0]?.id).toBe("c-base");

    // Codex #8: 205 individual acknowledgements never discard acknowledgement #1!
    let ackSt: typeof EMPTY_COORDINATION_STATE = { ...EMPTY_COORDINATION_STATE, nextSeq: 500 };
    for (let i = 1; i <= 205; i += 1) {
      ackSt = acknowledgeCoordinationSeq(ackSt, "b1", alex, { eventSeq: i * 2 }, NOW + i);
    }
    const ackView = buildCoordinationView(
      {
        ...ackSt,
        events: [
          { seq: 2, id: "e2", sourceLine: "b2", sourceRevision: 1, actor: sam, at: new Date(NOW).toISOString(), kind: "handoff_note", deltas: [], affectedAreas: ["Roof"], summary: "Early handoff" },
        ],
        claims: [rRoof.claim],
      },
      { line: "b1", lineName: "B1", actor: alex, readableLines: new Map([["b1", "B1"], ["b2", "B2"]]) },
    );
    expect(ackView.relevantChanges[0]?.unseen).toBe(false);

    // Claude area matching: Level 1 <-> Level 01 / L1 / Level 1 East match; whole-scope excludes on Roof don't hide Roof+Level 1.
    expect(claimsOverlap({ title: "A", scope: { disciplines: ["mechanical"], areas: ["Level 1"] } }, { title: "B", scope: { disciplines: ["mechanical"], areas: ["Level 1 East"] } }).overlaps).toBe(true);
    expect(claimsOverlap({ title: "A", scope: { disciplines: ["mechanical"], areas: ["Level 1"] } }, { title: "B", scope: { disciplines: ["mechanical"], areas: ["L1"] } }).overlaps).toBe(true);
    expect(claimsOverlap({ title: "A", scope: { disciplines: ["mechanical"], areas: ["Level 1"] } }, { title: "B", scope: { disciplines: ["mechanical"], areas: ["Level 01"] } }).overlaps).toBe(true);
    expect(claimsOverlap({ title: "A", scope: { disciplines: ["mechanical"], excludes: ["Roof"] } }, { title: "B", scope: { disciplines: ["mechanical"], areas: ["Roof", "Level 1"] } }).overlaps).toBe(true);

    expect(coordinationPolicyOf(DEFAULT_SETTINGS)).toEqual({ routine: "autonomous" });
    const onBranch = executeCommand(emptyModel("site-1~b1"), { type: "set_coordination_policy", routine: "ask_each_time", expected: "autonomous" });
    expect(onBranch.ok).toBe(false);
    const onMain = executeCommand(emptyModel("site-1"), { type: "set_coordination_policy", routine: "ask_each_time", expected: "autonomous" });
    expect(onMain.ok).toBe(true);
    if (onMain.ok) expect(coordinationPolicyOf(onMain.model.settings)).toEqual({ routine: "ask_each_time" });
  });

  it("covers R3 kernel guarantees: private role isolation, claimSeq tie-breaking, numbered rooms vs Level 1, separate auto/declared caps, and restricted baseline redaction (B2/B3/B5/Codex #1/#5/#7)", () => {
    const alex = agent("alex", "Alex", "a-1", "Alex Agent");
    const ben = agent("ben", "Ben", "b-1", "Ben Agent");
    const sam = agent("sam", "Sam", "s-1", "Sam Agent");

    let st = EMPTY_COORDINATION_STATE;
    const priv = upsertCoordinationClaim(st, { line: "b-priv", actor: alex, title: "RTU sizing", scope: { disciplines: ["mechanical"], areas: ["Roof"] } }, NOW, () => "claim-zzz");
    expect(priv.ok).toBe(true);
    if (!priv.ok) return;
    st = priv.state;
    const pub1 = upsertCoordinationClaim(
      st,
      { line: "b-pub1", actor: ben, title: "RTU sizing", scope: { disciplines: ["mechanical"], areas: ["Roof"] }, readableLines: new Set(["b-pub1"]) },
      NOW,
      () => "claim-zzz-pub",
    );
    expect(pub1.ok).toBe(true);
    if (!pub1.ok) return;
    expect(pub1.claim.role).toBe("lead");
    expect(pub1.overlaps).toHaveLength(0);
    st = pub1.state;
    const pub2 = upsertCoordinationClaim(
      st,
      { line: "b-pub2", actor: sam, title: "RTU sizing", scope: { disciplines: ["mechanical"], areas: ["Roof"] }, readableLines: new Set(["b-pub1", "b-pub2"]) },
      NOW,
      () => "claim-aaa",
    );
    expect(pub2.ok).toBe(true);
    if (!pub2.ok) return;
    expect(pub2.claim.role).toBe("supporting");
    expect(pub2.claim.leadClaimId).toBe("claim-zzz-pub");

    const pub1Edited = upsertCoordinationClaim(
      pub2.state,
      { id: "claim-zzz-pub", line: "b-pub1", actor: ben, title: "RTU sizing", scope: { disciplines: ["mechanical"], areas: ["Roof"], tags: ["phase-2"] }, readableLines: new Set(["b-pub1", "b-pub2"]) },
      NOW + 1000,
      () => "unused",
    );
    expect(pub1Edited.ok).toBe(true);
    if (!pub1Edited.ok) return;
    expect(pub1Edited.claim.role).toBe("lead");

    const pubView = buildCoordinationView(pub1Edited.state, {
      line: "b-pub1",
      lineName: "Pub 1",
      actor: ben,
      readableLines: new Map([["b-pub1", "Pub 1"], ["b-pub2", "Pub 2"]]),
    });
    expect(pubView.claims.find((c) => c.id === "claim-zzz-pub")?.role).toBe("lead");
    expect(pubView.claims.find((c) => c.id === "claim-aaa")?.role).toBe("supporting");

    const level1Ev = {
      seq: 10,
      id: "ev-l1",
      sourceLine: "b-mech",
      sourceRevision: 5,
      actor: alex,
      at: new Date(NOW).toISOString(),
      kind: "element_changed" as const,
      deltas: [],
      affectedDisciplines: ["electrical"],
      area: "Level 1",
      affectedAreas: ["Level 1"],
      summary: "Level 1 panel load changed",
    };
    for (const roomArea of ["Kitchen", "Data Hall 01", "Room 101", "Data Hall 02", "Electrical Room 2", "G713"]) {
      const cRoom = upsertCoordinationClaim(
        EMPTY_COORDINATION_STATE,
        { line: "b-elec", actor: ben, title: `Power in ${roomArea}`, scope: { disciplines: ["electrical"], areas: [roomArea] } },
        NOW,
        () => "c-room",
      );
      expect(cRoom.ok).toBe(true);
      if (!cRoom.ok) return;
      const vRoom = buildCoordinationView(
        { ...cRoom.state, nextSeq: 11, events: [level1Ev] },
        { line: "b-elec", lineName: "Electrical", actor: ben, readableLines: new Map([["b-elec", "Electrical"], ["b-mech", "Mech"]]) },
      );
      expect(vRoom.relevantChanges).toHaveLength(1);
    }

    let depState = EMPTY_COORDINATION_STATE;
    const decl = upsertCoordinationDependencies(
      depState,
      { line: "b-struct", actor: ben, items: [{ origin: "declared", kind: "element", elementIds: ["rtu-1"], fields: ["weight"], assumption: "Beams sized for 10,800 lb" }] },
      NOW,
      () => "dep-declared",
    );
    expect(decl.ok).toBe(true);
    if (!decl.ok) return;
    depState = decl.state;
    for (let i = 0; i < 130; i += 1) {
      const auto = upsertCoordinationDependencies(
        depState,
        { line: "b-struct", actor: ben, items: [{ origin: "auto", kind: "element", elementIds: [`el-${i}`], assumption: `Auto link ${i}` }] },
        NOW + i + 1,
        () => `dep-auto-${i}`,
      );
      expect(auto.ok).toBe(true);
      if (!auto.ok) return;
      depState = auto.state;
    }
    expect(depState.dependencies.some((d) => d.id === "dep-declared")).toBe(true);

    const secretDep = upsertCoordinationDependencies(
      EMPTY_COORDINATION_STATE,
      {
        line: MAIN_LINE_ID,
        actor: alex,
        items: [{ origin: "declared", kind: "element", targetLine: "b-secret", elementIds: ["roof"], baselineLine: "b-secret", baselineRevision: 3, baseline: { roof: { elevationMm: 5678 } }, assumption: "Roof elevation" }],
      },
      NOW,
      () => "dep-secret",
    );
    expect(secretDep.ok).toBe(true);
    if (!secretDep.ok) return;
    const redactedView = buildCoordinationView(secretDep.state, {
      line: MAIN_LINE_ID,
      lineName: "Main",
      actor: ben,
      readableLines: new Map([[MAIN_LINE_ID, "Main"]]),
    });
    const projSecret = redactedView.dependencies[0];
    expect(projSecret?.status).toBe("unverified");
    expect(projSecret?.sourceRedacted).toBe(true);
    expect(projSecret?.baseline).toBeUndefined();
    expect(projSecret?.targetLine).toBeUndefined();
    expect(projSecret?.baselineLine).toBeUndefined();
  });

  it("covers R4 kernel guarantees: reverted change restores holds (N2), derivedElementIds redacted (Codex #3), title-change demotes (Codex #7), active-first 200-claim cap, mixed areas, and 25+ distinct watched instances (Codex #4)", () => {
    const alex = agent("alex", "Alex", "a-1", "Alex Agent");
    const ben = agent("ben", "Ben", "b-1", "Ben Agent");

    // Codex #7: Changing an older unrelated claim's title to match an incumbent lead demotes it to supporting.
    let st = EMPTY_COORDINATION_STATE;
    const cA = upsertCoordinationClaim(st, { line: "b1", actor: alex, title: "Electrical feeders" }, NOW, () => "c-a");
    expect(cA.ok).toBe(true);
    if (!cA.ok) return;
    st = cA.state;
    const cB = upsertCoordinationClaim(st, { line: "b2", actor: ben, title: "Roof framing" }, NOW + 1000, () => "c-b");
    expect(cB.ok).toBe(true);
    if (!cB.ok) return;
    expect(cB.claim.role).toBe("lead");
    st = cB.state;
    const cARenamed = upsertCoordinationClaim(st, { id: "c-a", line: "b1", actor: alex, title: "Roof framing" }, NOW + 2000, () => "unused");
    expect(cARenamed.ok).toBe(true);
    if (!cARenamed.ok) return;
    expect(cARenamed.claim.role).toBe("supporting");
    expect(cARenamed.claim.leadClaimId).toBe("c-b");

    // 200 completed claims never evict an active lead claim.
    let capState = cB.state;
    for (let i = 0; i < 205; i += 1) {
      const done = upsertCoordinationClaim(
        capState,
        { id: `c-done-${i}`, line: `b-done-${i}`, actor: alex, title: `Finished task ${i}`, status: "done" },
        NOW + 5000 + i,
        () => `c-done-${i}`,
      );
      expect(done.ok).toBe(true);
      if (!done.ok) return;
      capState = done.state;
    }
    expect(capState.claims.some((c) => c.id === "c-b" && c.role === "lead")).toBe(true);

    // Mixed areas: claim on ["Level 2", "Kitchen"] receives cross-discipline alert from "Level 1".
    const mixedClaim = upsertCoordinationClaim(
      EMPTY_COORDINATION_STATE,
      { line: "b-elec", actor: ben, title: "Mixed area power", scope: { disciplines: ["electrical"], areas: ["Level 2", "Kitchen"] } },
      NOW,
      () => "c-mixed",
    );
    expect(mixedClaim.ok).toBe(true);
    if (!mixedClaim.ok) return;
    const mixedView = buildCoordinationView(
      {
        ...mixedClaim.state,
        nextSeq: 11,
        events: [
          { seq: 10, id: "ev-l1", sourceLine: "b-mech", sourceRevision: 2, actor: alex, at: new Date(NOW).toISOString(), kind: "element_changed", deltas: [], affectedDisciplines: ["electrical"], area: "Level 1", affectedAreas: ["Level 1"], summary: "Level 1 update" },
        ],
      },
      { line: "b-elec", lineName: "Electrical", actor: ben, readableLines: new Map([["b-elec", "Electrical"], ["b-mech", "Mech"]]) },
    );
    expect(mixedView.relevantChanges).toHaveLength(1);

    // Claude N2: Reverted change (10,800 -> 12,400 -> 10,800) reports `holds` when live snapshot confirms 10,800!
    const depRes = upsertCoordinationDependencies(
      EMPTY_COORDINATION_STATE,
      {
        line: "b-struct",
        actor: ben,
        items: [{
          origin: "declared",
          kind: "element",
          targetLine: "b-mech",
          elementIds: ["rtu-1"],
          derivedElementIds: ["secret-type-1"],
          fields: ["weight"],
          baseline: { "rtu-1": { weight: 10800 } },
          baselineLine: "b-mech",
          assumption: "Beams sized for 10,800 lb",
        }],
      },
      NOW,
      () => "dep-revert",
    );
    expect(depRes.ok).toBe(true);
    if (!depRes.ok) return;
    const withRevertEvents = {
      ...depRes.state,
      nextSeq: 20,
      events: [
        { seq: 11, id: "e-up", sourceLine: "b-mech", sourceRevision: 2, actor: alex, at: new Date(NOW + 1000).toISOString(), kind: "element_changed" as const, elementId: "rtu-1", deltas: [{ field: "typeValues.weight", previous: 10800, next: 12400 }], summary: "10,800 -> 12,400" },
        { seq: 12, id: "e-back", sourceLine: "b-mech", sourceRevision: 3, actor: alex, at: new Date(NOW + 2000).toISOString(), kind: "element_changed" as const, elementId: "rtu-1", deltas: [{ field: "typeValues.weight", previous: 12400, next: 10800 }], summary: "12,400 -> 10,800" },
      ],
    };
    const revertedView = buildCoordinationView(withRevertEvents, {
      line: "b-struct",
      lineName: "Structural",
      actor: ben,
      readableLines: new Map([["b-struct", "Structural"], ["b-mech", "Mechanical"]]),
      readLiveBaseline: () => ({ "rtu-1": { weight: 10800 } }),
    });
    expect(revertedView.dependencies[0]?.status).toBe("holds");

    // Codex #3: Redacted source strips `derivedElementIds` too (no restricted type ID leaked!).
    const redactedDerivedView = buildCoordinationView(depRes.state, {
      line: "b-struct",
      lineName: "Structural",
      actor: ben,
      readableLines: new Map([["b-struct", "Structural"]]),
    });
    expect(redactedDerivedView.dependencies[0]?.sourceRedacted).toBe(true);
    expect(redactedDerivedView.dependencies[0]?.derivedElementIds).toBeUndefined();
    expect(redactedDerivedView.dependencies[0]?.elementIds).toEqual(["rtu-1"]);

    // Codex #4: 25 user elementIds + 25 distinct derivedElementIds stay completely untruncated!
    const manyIds = Array.from({ length: 25 }, (_, i) => `inst-${i}`);
    const manyTypes = Array.from({ length: 25 }, (_, i) => `type-${i}`);
    const manyDep = upsertCoordinationDependencies(
      EMPTY_COORDINATION_STATE,
      { line: "b-struct", actor: ben, items: [{ origin: "declared", kind: "element", elementIds: manyIds, derivedElementIds: manyTypes, assumption: "25 rooftop units" }] },
      NOW,
      () => "dep-many",
    );
    expect(manyDep.ok).toBe(true);
    if (!manyDep.ok) return;
    expect(manyDep.saved[0]?.elementIds).toHaveLength(25);
    expect(manyDep.saved[0]?.derivedElementIds).toHaveLength(25);
  });
});
