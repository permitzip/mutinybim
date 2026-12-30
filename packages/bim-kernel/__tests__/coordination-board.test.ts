// SPDX-License-Identifier: Apache-2.0
import {
  DEFAULT_SETTINGS,
  MAIN_LINE_ID,
  acknowledgeCoordinationSeq,
  appendCoordinationEvents,
  asElementId,
  asRevision,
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
  COORDINATION_MAX_DECISIONS,
  proposeCoordinationDecision,
  readCoordinationState,
  releaseCoordinationDecisionReservation,
  removeCoordinationClaim,
  reserveCoordinationDecisionConfirmation,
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

    // Another owner or another branch reusing Ana's claim ID is refused.
    const hijack = upsertCoordinationClaim(
      second.state,
      { id: first.claim.id, line: "b2", actor: bob, title: "Hijacked claim" },
      NOW + 3000,
      id,
    );
    expect(hijack.ok).toBe(false);
    const badRemove = removeCoordinationClaim(second.state, "b2", bob, first.claim.id);
    // Someone else's id reads like one that was never used: nothing is released, and nothing is told.
    expect(badRemove).toMatchObject({ ok: true, removed: 0, state: { claims: second.state.claims } });

    const removed = removeCoordinationClaim(second.state, "b1", anaRenamed);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.removed).toBe(2);
    expect(removed.state.claims).toHaveLength(0);
  });

  it("first claimant leads on overlapping scope, promotes next supporter on release, and detects realistic duplicate variants", () => {
    const id = seqId();
    const sam = agent("sam", "Sam", "claude", "Claude");
    const alex = agent("alex", "Alex", "codex", "Codex");
    const jo = agent("jo", "Jo", "gemini", "Gemini");

    // Documented example: excludes ["roof framing"] must NOT exclude area "Roof" by substring.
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

  it("the same title in the same place is one assignment, whatever discipline each side calls it, unless one excludes the other", () => {
    const rooftop = (discipline: string, area = "Roof") => ({ title: "Rooftop equipment and supports", scope: { disciplines: [discipline], areas: [area] } });
    expect(claimsOverlap(rooftop("mechanical"), rooftop("hvac")).overlaps).toBe(true);
    expect(claimsOverlap(rooftop("mechanical"), rooftop("hvac", "Level 1")).overlaps).toBe(false);
    expect(claimsOverlap(rooftop("mechanical"), { title: "Rooftop equipment supports layout", scope: { disciplines: ["hvac"], areas: ["Rooftop"] } }).overlaps).toBe(true);
    expect(claimsOverlap({ title: "Level 2 rough-in, plumbing", scope: { disciplines: ["plumbing"], areas: ["Level 2"] } }, { title: "Level 2 rough-in, electrical", scope: { disciplines: ["electrical"], areas: ["Level 2"] } }).overlaps).toBe(false);
    const piping = (side: string, other: string) => ({ title: `${side} piping`, scope: { disciplines: ["plumbing"], excludes: [`${other} piping`] } });
    expect(claimsOverlap(piping("Interior", "exterior"), piping("Exterior", "interior")).overlaps).toBe(false);
  });

  it("refuses one claim too many instead of dropping someone's", () => {
    const id = seqId();
    let state = EMPTY_COORDINATION_STATE;
    const claim = (n: number) => upsertCoordinationClaim(state, { line: `b-${n}`, actor: agent("sam", "Sam", "claude", "Claude"), title: `Scope ${n}`, scope: { areas: [`Zone ${n}`] } }, NOW + n, id);
    for (let n = 0; n < 200; n += 1) {
      const saved = claim(n);
      if (saved.ok) state = saved.state;
    }
    expect(claim(200)).toMatchObject({ ok: false, reason: expect.stringContaining("already has 200 open claims") });
    expect(state.claims).toHaveLength(200);
  });

  it("divides interior and exterior work without false overlap", () => {
    const interior = { title: "Interior domestic water", scope: { disciplines: ["water"], areas: ["interior"], excludes: ["exterior"] } };
    const exterior = { title: "Exterior site domestic water", scope: { disciplines: ["water"], areas: ["exterior"], excludes: ["interior"] } };
    expect(claimsOverlap(interior, exterior).overlaps).toBe(false);
  });

  it("reports the weight and voltage of replaced equipment past the event cap, and marks one update read at a time", () => {
    const id = seqId();
    const sam = agent("sam", "Sam", "claude", "Claude");
    const alex = agent("alex", "Alex", "codex", "Codex");
    const unrelated = agent("pat", "Pat", "other", "Other");

    // Seed a real RTU with two distinct part types (10,800 lb / 208 V vs 12,400 lb / 480 V) and swap with real `set_part_type`.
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
            review: { baseline, baselinePresence: { "rtu-3": true } },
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

    // 30-element commit with rtu-3 at index 29: watchedElementIds ensures rtu-3 is NEVER dropped by the 24-event cap.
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
    state = appendCoordinationEvents(state, events, { sourceLine: "b-mech", sourceRevision: 2 }).state;

    // Idempotent duplicate commit replay does not duplicate events.
    const dupAppend = appendCoordinationEvents(state, events, { sourceLine: "b-mech", sourceRevision: 2 });
    expect(dupAppend.added).toHaveLength(0);

    // Even after 520 unrelated events roll through, watched RTU-3 alert is preserved AND live baseline comparison catches drift.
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

    // Multi-element handoff where watched id is second in elementIds still matches.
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
      own: beforeModel,
      readings: new Map([["b-mech", { ids: Object.keys(afterModel.elements), live: afterModel, started: beforeModel, revision: 2, start: 1 }]]),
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

    // Per-event ack: marking ONLY the newest unseen event leaves older unseen events still unseen.
    const newestSeq = samView.relevantChanges[0]!.event.seq;
    const totalUnseenBefore = samView.relevantChanges.filter((r) => r.unseen).length;
    state = acknowledgeCoordinationSeq(state, "b-struct", sam, { eventSeq: newestSeq }, NOW + 5 * 86_400_000);
    const samAfterSingleAck = buildCoordinationView(state, { line: "b-struct", lineName: "Structural", actor: sam, readableLines: readable, nowMs: NOW + 5 * 86_400_000 + 1000 });
    expect(samAfterSingleAck.relevantChanges.filter((r) => r.unseen).length).toBe(totalUnseenBefore - 1);
    expect(samAfterSingleAck.relevantChanges.find((r) => r.event.seq === newestSeq)?.unseen).toBe(false);

    // EvaluateCoordinationForEdit suggests impact for shared equipment spec changes without scanning connections linearly.
    const mechView = buildCoordinationView(state, { line: "b-mech", lineName: "Mechanical", actor: alex, readableLines: readable, nowMs: NOW + 20_000 });
    const evalEdit = evaluateCoordinationForEdit({ view: mechView, model: afterModel, beforeModel, touchedIds: ["rtu-3"] });
    expect(evalEdit.suggestedImpacts.some((s) => s.claim.line === "b-struct")).toBe(true);
  });

  it("enforces decision immutability, controlling-person canConfirm, restricted redaction, and private questionLine event filtering", () => {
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

    // Non-controlling human editor (canManage: false) must see canConfirm: false.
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
    // Only a person confirms: the proposer's own agent is never offered it.
    const offered = (actor: typeof alexHuman | typeof alexAgent) =>
      buildCoordinationView(proposed.state, { line: "b-mech", lineName: "Mechanical", actor, readableLines: allReadable, canViewRestrictedSources: true }).decisions[0]?.canConfirm;
    expect([offered(alexHuman), offered(alexAgent)]).toEqual([true, false]);

    const confirmed = confirmCoordinationDecision(
      proposed.state,
      { decisionId: proposed.decision.id, outcome: "confirmed", actor: alexHuman, note: "Confirmed from OAC #4", shareSource: false },
      NOW + 5000,
      id,
    );
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;

    // Confirming it is seeing it. The same person's agent and everyone else still hear about it.
    const claimed = upsertCoordinationClaim(confirmed.state, { line: "b-struct", actor: samHuman, title: "Roof framing", scope: { disciplines: ["structure"] } }, NOW + 5500, id);
    if (!claimed.ok) throw new Error(claimed.reason);
    const hears = (actor: CoordinationActor) =>
      buildCoordinationView(claimed.state, { line: "b-struct", lineName: "Structural", actor, readableLines: allReadable }).relevantChanges.map((r) => r.unseen);
    expect(hears(alexHuman)).toEqual([false]);
    expect(hears(alexAgent)).toEqual([true]);
    expect(hears(samHuman)).toEqual([true]);

    // Confirmed decisions are immutable: re-proposing with the same ID MUST fail.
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

    // Reader who can read b-mech but NOT b-private-q sees NEITHER the decision NOR its decision_confirmed event.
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

  it("refuses null, damaged or future-version payloads on strict parse and enforces Main-only set_coordination_policy", () => {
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

    // Moving an older Roof lead into an already-claimed Basement scope demotes it so duplicate leads never exist.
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

    // 205 individual acknowledgements never discard acknowledgement #1.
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

  it("keeps private roles private, breaks ties by claim order, tells room 101 from Level 1, and caps automatic and declared records apart", () => {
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
        items: [{ origin: "declared", kind: "element", targetLine: "b-secret", elementIds: ["roof"], baselineLine: "b-secret", baselineRevision: 3, review: { baseline: { roof: { elevationMm: 5678 } }, baselinePresence: { roof: true } }, assumption: "Roof elevation" }],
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

  it("demotes a claim retitled onto another's work, keeps active claims past the cap, matches mixed areas, and hides type ids of a private source", () => {
    const alex = agent("alex", "Alex", "a-1", "Alex Agent");
    const ben = agent("ben", "Ben", "b-1", "Ben Agent");

    // Changing an older unrelated claim's title to match an incumbent lead demotes it to supporting.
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
          review: { baseline: { "rtu-1": { weight: 10800 } }, baselinePresence: { "rtu-1": true } },
          baselineLine: "b-mech",
          assumption: "Beams sized for 10,800 lb",
        }],
      },
      NOW,
      () => "dep-revert",
    );
    expect(depRes.ok).toBe(true);
    if (!depRes.ok) return;
    // Redacted source strips `derivedElementIds` too (no restricted type ID leaked!).
    const redactedDerivedView = buildCoordinationView(depRes.state, {
      line: "b-struct",
      lineName: "Structural",
      actor: ben,
      readableLines: new Map([["b-struct", "Structural"]]),
    });
    expect(redactedDerivedView.dependencies[0]?.sourceRedacted).toBe(true);
    expect(redactedDerivedView.dependencies[0]?.derivedElementIds).toBeUndefined();
    expect(redactedDerivedView.dependencies[0]?.elementIds).toEqual(["rtu-1"]);

    // 25 user elementIds + 25 distinct derivedElementIds stay completely untruncated.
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

  it("captures fields by label, reports moved and resized work, locks a decision while it is confirmed, and keeps watched updates past the cap", () => {
    const alex = agent("alex", "Alex", "a-1", "Alex Agent");
    const alexHuman = human("alex", "Alex");
    const ben = agent("ben", "Ben", "b-1", "Ben Agent");

    const baseModel = (elements: Record<string, unknown>, rev = 1): ModelState => ({
      modelId: "m-r5",
      revision: asRevision(rev),
      elements: elements as unknown as ModelState["elements"],
      connections: [],
      settings: { projectName: "R5", units: "imperial" } as unknown as ModelState["settings"],
    });

    const ptBefore = {
      id: asElementId("pt-rtu"),
      kind: "part_type",
      version: 1,
      authoredRev: {},
      definition: {
        id: "pt-rtu",
        name: "RTU-1",
        category: "mechanical",
        parameters: [
          { name: "weight", label: "Operating weight", unit: "lb" },
          { name: "voltage", label: "Voltage", unit: "V" },
          { name: "mca", label: "MCA", unit: "A" },
        ],
        typeValues: { weight: 10800, voltage: 480 },
      },
    };
    const rtuBefore = {
      id: asElementId("rtu-1"),
      kind: "part",
      version: 1,
      authoredRev: {},
      typeId: asElementId("pt-rtu"),
      levelId: asElementId("lvl-roof"),
      position: { x: 1000, y: 2000 },
      offsetMm: 0,
      rotationDeg: 0,
      mark: "RTU-1",
      values: {},
    };
    const mBefore = baseModel({ "pt-rtu": ptBefore, "rtu-1": rtuBefore }, 1);

    // Case 2: fields: ["voltage", "Operating weight"], weight 10,800 -> 12,400
    const mHeavy = baseModel({
      "pt-rtu": { ...ptBefore, definition: { ...ptBefore.definition, typeValues: { weight: 12400, voltage: 480 } } },
      "rtu-1": rtuBefore,
    }, 2);
    const snapLabelBefore = captureElementBaseline(mBefore, ["rtu-1"], ["voltage", "Operating weight"]);
    expect(snapLabelBefore["rtu-1"]?.["Operating weight"]).toBe(10800);
    const snapLabelAfter = captureElementBaseline(mHeavy, ["rtu-1"], ["voltage", "Operating weight"]);
    expect(snapLabelAfter["rtu-1"]?.["Operating weight"]).toBe(12400);

    // Case 3: fields: ["weight", "mca"], `mca` starts unset (null) then set to 62
    const mMcaSet = baseModel({
      "pt-rtu": { ...ptBefore, definition: { ...ptBefore.definition, typeValues: { weight: 10800, voltage: 480, mca: 62 } } },
      "rtu-1": rtuBefore,
    }, 2);
    const snapMcaBefore = captureElementBaseline(mBefore, ["rtu-1"], ["weight", "mca"]);
    expect(snapMcaBefore["rtu-1"]?.mca).toBeNull();
    const snapMcaAfter = captureElementBaseline(mMcaSet, ["rtu-1"], ["weight", "mca"]);
    expect(snapMcaAfter["rtu-1"]?.mca).toBe(62);

    // Pipe moved 1 m, pipe resized 2" -> 6", RTU rotated 90°, wall & beam moved 3 m ALL emit events.
    const pipeBefore = {
      id: asElementId("pipe-1"),
      kind: "run_segment",
      version: 1,
      authoredRev: {},
      domain: "pipe",
      systemId: asElementId("sys-cw"),
      levelId: asElementId("lvl-1"),
      start: { x: 0, y: 0, z: 3000 },
      end: { x: 5000, y: 0, z: 3000 },
      size: { shape: "pipe", nominalMm: 50.8, material: "copper" },
      links: {},
      branches: [],
      flow: 40,
    };
    const wallBefore = {
      id: asElementId("wall-1"),
      kind: "wall",
      version: 1,
      authoredRev: {},
      start: { x: 0, y: 0 },
      end: { x: 6000, y: 0 },
      thickness: 200,
      height: 3200,
      wallType: "W1",
    };
    const beamBefore = {
      id: asElementId("beam-1"),
      kind: "beam",
      version: 1,
      authoredRev: {},
      sectionName: "W12x26",
      start: { x: 0, y: 3000 },
      end: { x: 6000, y: 3000 },
    };
    const geomBefore = baseModel({ "pipe-1": pipeBefore, "rtu-1": rtuBefore, "wall-1": wallBefore, "beam-1": beamBefore }, 1);
    const geomAfter = baseModel({
      "pipe-1": { ...pipeBefore, start: { x: 0, y: 1000, z: 3000 }, end: { x: 5000, y: 1000, z: 3000 }, size: { shape: "pipe", nominalMm: 152.4, material: "copper" } },
      "rtu-1": { ...rtuBefore, rotationDeg: 90 },
      "wall-1": { ...wallBefore, start: { x: 0, y: 3000 }, end: { x: 6000, y: 3000 } },
      "beam-1": { ...beamBefore, start: { x: 0, y: 6000 }, end: { x: 6000, y: 6000 } },
    }, 2);
    const geomEvents = diffElementsForCoordination({
      before: geomBefore,
      after: geomAfter,
      changedIds: ["pipe-1", "rtu-1", "wall-1", "beam-1"],
      removedIds: [],
      sourceLine: "b-mech",
      sourceRevision: 2,
      actor: alex,
      at: new Date(NOW + 300).toISOString(),
      newEventId: () => `ev-${Math.random().toString(36).slice(2, 8)}`,
    });
    expect(geomEvents.map((e) => e.elementId)).toEqual(["pipe-1", "rtu-1", "wall-1", "beam-1"]);
    const pipeEv = geomEvents.find((e) => e.elementId === "pipe-1");
    expect(pipeEv?.deltas.some((d) => d.field === "start")).toBe(true);
    expect(pipeEv?.deltas.some((d) => d.field === "size")).toBe(true);
    expect(geomEvents.find((e) => e.elementId === "rtu-1")?.deltas.some((d) => d.field === "rotationDeg" && d.next === 90)).toBe(true);

    // Tokenized confirmation lock blocks same-person reject, second confirm, and 205-proposal eviction.
    const prop = proposeCoordinationDecision(
      EMPTY_COORDINATION_STATE,
      { line: "b-mech", title: "Curb spec", decision: "Use 18 in. curb", source: { kind: "meeting", title: "OAC #5" }, actor: alex },
      NOW,
      () => "dec-lock",
    );
    expect(prop.ok).toBe(true);
    if (!prop.ok) return;
    const resLock = reserveCoordinationDecisionConfirmation(
      prop.state,
      { decisionId: "dec-lock", expectedSeq: prop.decision.seq, actor: alexHuman, token: "tok-1" },
      NOW + 100,
    );
    expect(resLock.ok).toBe(true);
    if (!resLock.ok) return;
    // Same person rejecting while tok-1 is active MUST be refused:
    const samePersonReject = confirmCoordinationDecision(
      resLock.state,
      { decisionId: "dec-lock", outcome: "rejected", actor: alexHuman, expectedSeq: prop.decision.seq },
      NOW + 200,
      () => "ev-no",
    );
    expect(samePersonReject.ok).toBe(false);
    // Wrong token cannot release the lock:
    const wrongRelease = releaseCoordinationDecisionReservation(resLock.state, "dec-lock", "wrong-tok");
    expect(wrongRelease.decisions[0]?.confirming?.token).toBe("tok-1");
    // 205 additional proposals MUST NOT evict the actively confirming decision:
    let floodDec = resLock.state;
    for (let i = 0; i < 205; i += 1) {
      const p = proposeCoordinationDecision(
        floodDec,
        { line: "b-mech", title: `Flood ${i}`, decision: `Decision ${i}`, source: { kind: "meeting", title: "OAC" }, actor: alex },
        NOW + 300 + i,
        () => `dec-flood-${i}`,
      );
      expect(p.ok).toBe(true);
      if (!p.ok) return;
      floodDec = p.state;
    }
    expect(floodDec.decisions.some((d) => d.id === "dec-lock" && d.confirming?.token === "tok-1")).toBe(true);
    // Completing with the matching token succeeds:
    const goodConfirm = confirmCoordinationDecision(
      floodDec,
      { decisionId: "dec-lock", outcome: "confirmed", actor: alexHuman, expectedSeq: prop.decision.seq, lockToken: "tok-1" },
      NOW + 1000,
      () => "ev-ok",
    );
    expect(goodConfirm.ok).toBe(true);

    // Trimming > 500 events keeps watched event #2 (not only #1) AND persists `trimmedBeforeSeq`.
    const trimDep = upsertCoordinationDependencies(
      EMPTY_COORDINATION_STATE,
      { line: "b-struct", actor: ben, items: [{ origin: "declared", kind: "element", elementIds: ["rtu-1"], review: { baseline: { "rtu-1": { weight: 10800 } }, baselinePresence: { "rtu-1": true } }, assumption: "Watch RTU" }] },
      NOW,
      () => "dep-trim",
    );
    expect(trimDep.ok).toBe(true);
    if (!trimDep.ok) return;
    let trimSt = appendCoordinationEvents(trimDep.state, [
      { id: "ev-w1", sourceLine: "b-mech", sourceRevision: 2, actor: alex, at: new Date(NOW + 10).toISOString(), kind: "element_changed", elementId: "rtu-1", deltas: [{ field: "weight", previous: 10800, next: 11500 }], summary: "Watched #1" },
      { id: "ev-w2", sourceLine: "b-mech", sourceRevision: 3, actor: alex, at: new Date(NOW + 20).toISOString(), kind: "element_changed", elementId: "rtu-1", deltas: [{ field: "weight", previous: 11500, next: 12400 }], summary: "Watched #2" },
    ]).state;
    const bulkEvents = Array.from({ length: 520 }, (_, i) => ({
      id: `ev-bg-${i}`,
      sourceLine: "b-other",
      sourceRevision: i + 2,
      actor: alex,
      at: new Date(NOW + 100 + i).toISOString(),
      kind: "element_changed" as const,
      elementId: `wall-${i}`,
      deltas: [{ field: "height", previous: 3000, next: 3100 }],
      summary: `Bg ${i}`,
    }));
    trimSt = appendCoordinationEvents(trimSt, bulkEvents).state;
    expect(trimSt.events.some((e) => e.id === "ev-w2")).toBe(true);
    expect((trimSt.trimmedBeforeSeq ?? 0)).toBeGreaterThan(0);

  });

  it("reads a field in any letter case, keeps a long question whole, and never drops a confirmed decision for newer proposals", () => {
    const alex = agent("alex", "Alex", "a-1", "Alex Agent");
    const alexHuman = human("alex", "Alex");
    const mkModel = (elements: Record<string, unknown>, rev = 1): ModelState => ({
      modelId: "m-r6",
      revision: asRevision(rev),
      elements: elements as unknown as ModelState["elements"],
      connections: [],
      settings: { projectName: "R6", units: "imperial" } as unknown as ModelState["settings"],
    });

    // `elevationMm`, `elevationmm`, and `ELEVATIONMM` all capture 4500 and detect 4500 -> 4800.
    const m4500 = mkModel({ "lvl-roof": { id: asElementId("lvl-roof"), kind: "level", version: 1, authoredRev: {}, name: "Roof", elevationMm: 4500 } }, 1);
    const m4800 = mkModel({ "lvl-roof": { id: asElementId("lvl-roof"), kind: "level", version: 2, authoredRev: {}, name: "Roof", elevationMm: 4800 } }, 2);
    const evRaise = diffElementsForCoordination({
      before: m4500,
      after: m4800,
      changedIds: ["lvl-roof"],
      removedIds: [],
      sourceLine: "b-mech",
      sourceRevision: 2,
      actor: alex,
      at: new Date(NOW + 100).toISOString(),
      newEventId: () => "ev-raise",
    });
    for (const spelling of ["elevationMm", "elevationmm", "ELEVATIONMM"]) {
      expect(captureElementBaseline(m4500, ["lvl-roof"], [spelling])["lvl-roof"]?.[spelling]).toBe(4500);
    }
    expect(evRaise[0]?.deltas).toEqual([expect.objectContaining({ field: "elevationMm", previous: 4500, next: 4800 })]);

    // 720-char questionText is preserved in full without 600-char truncation.
    const longQ = "Q".repeat(720);
    const longProp = proposeCoordinationDecision(
      EMPTY_COORDINATION_STATE,
      { line: "b-mech", questionId: "q-long", questionText: longQ, title: "Long Q", decision: "Confirmed answer", source: { kind: "meeting", title: "OAC" }, actor: alex },
      NOW,
      () => "dec-long",
    );
    expect(longProp.ok).toBe(true);
    if (!longProp.ok) return;
    expect(longProp.decision.questionText).toBe(longQ);

    // Confirmed decisions are never evicted by 200 pending proposals.
    const confirmed = confirmCoordinationDecision(
      longProp.state,
      { decisionId: "dec-long", outcome: "confirmed", actor: alexHuman, expectedSeq: longProp.decision.seq },
      NOW + 100,
      () => "ev-conf",
    );
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;
    let stDec = confirmed.state;
    for (let i = 0; i < 205; i += 1) {
      const p = proposeCoordinationDecision(
        stDec,
        { line: "b-mech", title: `Pending ${i}`, decision: `Pending ${i}`, source: { kind: "meeting", title: "OAC" }, actor: alex },
        NOW + 200 + i,
        () => `dec-p-${i}`,
      );
      expect(p.ok).toBe(true);
      if (!p.ok) return;
      stDec = p.state;
    }
    expect(stDec.decisions.some((d) => d.id === "dec-long" && d.status === "confirmed")).toBe(true);

    // When work depends on every decision kept, one more is refused, not kept past the limit or dropped unsaid.
    let full = EMPTY_COORDINATION_STATE;
    const another = (state: typeof full, i: number) =>
      proposeCoordinationDecision(state, { line: "b-mech", title: `Relied on ${i}`, decision: `Relied on ${i}`, source: { kind: "meeting", title: "OAC" }, actor: alex }, NOW + i, () => `dec-r-${i}`);
    for (let i = 0; i < COORDINATION_MAX_DECISIONS; i += 1) {
      const next = another(full, i);
      if (!next.ok) throw new Error(next.reason);
      const relied = upsertCoordinationDependencies(next.state, { line: i % 2 ? "b-struct" : "b-elec", actor: alex, items: [{ id: `dep-r-${i}`, origin: "declared", kind: "decision", decisionId: next.decision.id, assumption: `Waits for ${i}` }] }, NOW + i, () => `dep-r-${i}`);
      if (!relied.ok) throw new Error(relied.reason);
      full = relied.state;
    }
    expect(another(full, COORDINATION_MAX_DECISIONS)).toMatchObject({ ok: false, reason: expect.stringContaining(`already keeps ${COORDINATION_MAX_DECISIONS} decisions`) });
  });

  it("keeps ids that differ only by punctuation apart, and gives a reopened claim no old seniority", () => {
    const alex = agent("alex", "Alex", "a-1", "Alex Agent");
    const ben = agent("ben", "Ben", "b-1", "Ben Agent");

    // Distinct element IDs `test-a` and `test_a` must never collapse during normalization.
    const depIds = upsertCoordinationDependencies(
      EMPTY_COORDINATION_STATE,
      {
        line: "b-struct",
        actor: ben,
        items: [{
          origin: "declared",
          kind: "element",
          elementIds: ["test-a", "test_a"],
          assumption: "Distinct IDs with hyphen vs underscore",
        }],
      },
      NOW,
      () => "dep-distinct-ids",
    );
    expect(depIds.ok).toBe(true);
    if (!depIds.ok) return;
    expect(depIds.saved[0]?.elementIds).toEqual(["test-a", "test_a"]);
    // Reopening a completed claim resets seniority so it does not hijack an intervening active lead.
    const c1 = upsertCoordinationClaim(
      EMPTY_COORDINATION_STATE,
      { id: "c-alex", line: "b-mech", actor: alex, title: "Roof RTU", scope: { disciplines: ["mechanical"], areas: ["Roof"] } },
      NOW,
      () => "c-alex",
    );
    expect(c1.ok).toBe(true);
    if (!c1.ok) return;
    const c1Done = upsertCoordinationClaim(
      c1.state,
      { id: "c-alex", line: "b-mech", actor: alex, title: "Roof RTU", status: "done", scope: { disciplines: ["mechanical"], areas: ["Roof"] } },
      NOW + 1000,
      () => "c-alex",
    );
    expect(c1Done.ok).toBe(true);
    if (!c1Done.ok) return;
    const c2 = upsertCoordinationClaim(
      c1Done.state,
      { id: "c-ben", line: "b-alt", actor: ben, title: "Roof RTU", scope: { disciplines: ["mechanical"], areas: ["Roof"] } },
      NOW + 2000,
      () => "c-ben",
    );
    expect(c2.ok).toBe(true);
    if (!c2.ok) return;
    expect(c2.claim.role).toBe("lead");
    const c1Reopen = upsertCoordinationClaim(
      c2.state,
      { id: "c-alex", line: "b-mech", actor: alex, title: "Roof RTU", status: "active", scope: { disciplines: ["mechanical"], areas: ["Roof"] } },
      NOW + 3000,
      () => "c-alex",
    );
    expect(c1Reopen.ok).toBe(true);
    if (!c1Reopen.ok) return;
    expect(c1Reopen.claim.role).toBe("supporting");
    expect(c1Reopen.claim.leadClaimId).toBe("c-ben");

    // `claimsOverlap` treats elementIds as exact identifiers (`unit-1` vs `unit_1` do NOT overlap!).
    const cHyphen = upsertCoordinationClaim(
      EMPTY_COORDINATION_STATE,
      { line: "b-ext", actor: alex, title: "Exterior chiller", scope: { elementIds: ["unit-1"] } },
      NOW,
      () => "c-unit-hyphen",
    );
    expect(cHyphen.ok).toBe(true);
    if (!cHyphen.ok) return;
    const cUnder = upsertCoordinationClaim(
      cHyphen.state,
      { line: "b-int", actor: ben, title: "Interior lighting", scope: { elementIds: ["unit_1"] } },
      NOW + 1000,
      () => "c-unit-under",
    );
    expect(cUnder.ok).toBe(true);
    if (!cUnder.ok) return;
    expect(cUnder.claim.role).toBe("lead");
    expect(cUnder.overlaps).toHaveLength(0);

  });

  it("aggregates shared part_type areas past the 32-instance cap and applies per-area exclusions symmetrically in preview and delivery", () => {
    const alex = agent("alex", "Alex", "a-1", "Mech Agent");
    const sam = agent("sam", "Sam", "s-1", "Struct Agent");
    const rtuDef = exampleRooftopUnit();
    let model = emptyModel("m-shared-type");
    for (const cmd of [
      { type: "create_level", levelId: asElementId("lvl-base"), name: "Basement", elevationMm: -3000 },
      { type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 4500 },
    ] as const) {
      const r = executeCommand(model, cmd);
      if (!r.ok) throw new Error(r.error.message);
      model = { ...r.model, revision: asRevision(model.revision + 1) };
    }
    // Place 32 instances in Basement FIRST, then 1 instance on Roof (33 total > 32 cap).
    for (let i = 0; i < 33; i += 1) {
      const r = executeCommand(model, {
        type: "place_part",
        partId: asElementId(`u-${i}`),
        typeId: "shared-rtu",
        ...(i === 0 ? { partType: { ...rtuDef, typeValues: { ...rtuDef.typeValues, weight: 10800 } } } : {}),
        levelId: asElementId(i < 32 ? "lvl-base" : "lvl-roof"),
        discipline: "mechanical",
        position: { x: 1000 + i * 200, y: 1000 },
        mark: `U-${i}`,
        values: {},
      });
      if (!r.ok) throw new Error(r.error.message);
      model = { ...r.model, revision: asRevision(model.revision + 1) };
    }
    const edited = executeCommand(model, {
      type: "set_parameters",
      id: asElementId("shared-rtu"),
      scope: "type",
      values: { weight: 12400 },
    });
    if (!edited.ok) throw new Error(edited.error.message);

    // Structural claims Roof while explicitly excluding Basement:
    const claimRes = upsertCoordinationClaim(
      EMPTY_COORDINATION_STATE,
      {
        line: "b-struct",
        actor: sam,
        title: "Roof framing",
        scope: { disciplines: ["structure"], areas: ["Roof"], excludes: ["Basement"] },
      },
      NOW,
      () => "claim-roof-excl-base",
    );
    expect(claimRes.ok).toBe(true);
    if (!claimRes.ok) return;

    const readable = new Map([["b-mech", "Mech"], ["b-struct", "Struct"]]);
    const mechView = buildCoordinationView(claimRes.state, {
      line: "b-mech",
      lineName: "Mech",
      actor: alex,
      readableLines: readable,
      nowMs: NOW,
    });
    // Preview MUST surface Roof framing even with 32 Basement instances before Roof AND `excludes: ["Basement"]`.
    const preview = evaluateCoordinationForEdit({
      view: mechView,
      model: edited.model,
      touchedIds: edited.changedIds,
    });
    expect(preview.suggestedImpacts.some((s) => s.claim.id === "claim-roof-excl-base")).toBe(true);

    // Delivery MUST ALSO deliver the weight change to Structural's Roof claim.
    const evs = diffElementsForCoordination({
      before: model,
      after: edited.model,
      changedIds: edited.changedIds,
      removedIds: edited.removedIds,
      sourceLine: "b-mech",
      sourceBranchName: "Mech",
      sourceRevision: Number(edited.model.revision),
      actor: alex,
      at: new Date(NOW + 1000).toISOString(),
      newEventId: () => "ev-shared-type",
    });
    expect(evs[0]?.affectedAreas).toEqual(expect.arrayContaining(["Basement", "Roof"]));
    const appended = appendCoordinationEvents(claimRes.state, evs);
    const structView = buildCoordinationView(appended.state, {
      line: "b-struct",
      lineName: "Struct",
      actor: sam,
      readableLines: readable,
      nowMs: NOW + 2000,
    });
    expect(structView.relevantChanges.some((r) => r.event.deltas.some((d) => d.previous === 10800 && d.next === 12400))).toBe(true);
  });

  it("retains independent active-claim parameter alerts across trimming, matches exact-ID claims past 32 shared-type instances, and keeps same-level instance edits silent across trades", () => {
    const alex = human("u-alex", "Alex");
    const sam = human("u-sam", "Sam");
    const ben = human("u-ben", "Ben");
    const rtuDef = exampleRooftopUnit();
    let model: ModelState = { ...emptyModel("coord-r13-kernel"), settings: DEFAULT_SETTINGS };
    const step = (cmd: Parameters<typeof executeCommand>[1]) => {
      const r = executeCommand(model, cmd);
      expect(r.ok).toBe(true);
      if (r.ok) model = r.model;
    };
    step({ type: "create_level", levelId: asElementId("lvl-1"), name: "Level 1", elevationMm: 0 });
    for (let i = 0; i < 35; i += 1) {
      step({
        type: "place_part",
        partId: asElementId(`rtu-${i}`),
        typeId: "pt-rtu-35",
        ...(i === 0
          ? {
              partType: {
                ...rtuDef,
                instanceParams: [
                  ...(rtuDef.instanceParams ?? []),
                  { name: "notes", label: "Notes", kind: "text" as const },
                  { name: "customTag", label: "Custom tag", kind: "text" as const },
                ],
                typeValues: { ...rtuDef.typeValues, weight: 10800, airflow: 4000 },
              },
            }
          : {}),
        levelId: asElementId("lvl-1"),
        discipline: "mechanical",
        position: { x: i * 1500, y: 0 },
        mark: `RTU-${i}`,
        values: {},
      });
    }
    const readable = new Map<string, string>([
      [MAIN_LINE_ID, "Main"],
      ["b-mech", "Mech"],
      ["b-struct", "Struct"],
      ["b-elec", "Elec"],
    ]);

    // 1. Exact-ID claim on instance #34 (past the 32-instance display cap) MUST hit preview `overlappingClaims`.
    const exactClaim = upsertCoordinationClaim(
      EMPTY_COORDINATION_STATE,
      {
        line: "b-struct",
        actor: sam,
        title: "RTU-34 Curb",
        scope: { disciplines: ["structure"], elementIds: ["rtu-34"] },
      },
      NOW,
      () => "claim-rtu-34",
    );
    expect(exactClaim.ok).toBe(true);
    if (!exactClaim.ok) return;
    const editedWeight = executeCommand(model, {
      type: "set_parameters",
      id: asElementId("rtu-0"),
      scope: "type",
      values: { weight: 13100 },
    });
    expect(editedWeight.ok).toBe(true);
    if (!editedWeight.ok) return;
    const mechView = buildCoordinationView(exactClaim.state, {
      line: "b-mech",
      lineName: "Mech",
      actor: alex,
      readableLines: readable,
      nowMs: NOW,
    });
    const preview = evaluateCoordinationForEdit({
      view: mechView,
      model: editedWeight.model,
      touchedIds: editedWeight.changedIds,
    });
    expect(preview.overlappingClaims.some((o) => o.claim.id === "claim-rtu-34")).toBe(true);

    // 2. Active Structural area claim with NO declared dependency retains BOTH weight AND airflow alerts after >500 filler events.
    const areaClaim = upsertCoordinationClaim(
      EMPTY_COORDINATION_STATE,
      {
        line: "b-struct",
        actor: sam,
        title: "Level 1 Framing",
        scope: { disciplines: ["structure"], areas: ["Level 1"] },
      },
      NOW,
      () => "claim-l1-struct",
    );
    expect(areaClaim.ok).toBe(true);
    if (!areaClaim.ok) return;
    const editedAirflow = executeCommand(editedWeight.model, {
      type: "set_parameters",
      id: asElementId("rtu-0"),
      scope: "type",
      values: { airflow: 5100 },
    });
    expect(editedAirflow.ok).toBe(true);
    if (!editedAirflow.ok) return;
    const evW = diffElementsForCoordination({
      before: model,
      after: editedWeight.model,
      changedIds: editedWeight.changedIds,
      removedIds: [],
      sourceLine: "b-mech",
      sourceBranchName: "Mech",
      sourceRevision: 2,
      actor: alex,
      at: new Date(NOW + 1000).toISOString(),
      newEventId: () => "ev-w",
    });
    const evA = diffElementsForCoordination({
      before: editedWeight.model,
      after: editedAirflow.model,
      changedIds: editedAirflow.changedIds,
      removedIds: [],
      sourceLine: "b-mech",
      sourceBranchName: "Mech",
      sourceRevision: 3,
      actor: alex,
      at: new Date(NOW + 2000).toISOString(),
      newEventId: () => "ev-a",
    });
    const fillers = Array.from({ length: 520 }, (_, i) => ({
      id: `fill-${i}`,
      sourceLine: "b-elec",
      sourceRevision: 10 + i,
      actor: ben,
      at: new Date(NOW + 3000 + i).toISOString(),
      kind: "handoff_note" as const,
      summary: `Filler ${i}`,
      deltas: [],
    }));
    const afterEvents = appendCoordinationEvents(
      appendCoordinationEvents(appendCoordinationEvents(areaClaim.state, evW).state, evA).state,
      fillers,
    ).state;
    const structView = buildCoordinationView(afterEvents, {
      line: "b-struct",
      lineName: "Struct",
      actor: sam,
      readableLines: readable,
      nowMs: NOW + 10_000,
    });
    expect(structView.relevantChanges.some((r) => r.event.deltas.some((d) => d.previous === 10800 && d.next === 13100))).toBe(true);
    expect(structView.relevantChanges.some((r) => r.event.deltas.some((d) => d.previous === 4000 && d.next === 5100))).toBe(true);

    // 3. Same-level instance-parameter edits (`values.*`) on unconnected parts stay silent across trades.
    const instEdited = executeCommand(model, {
      type: "set_parameters",
      id: asElementId("rtu-0"),
      scope: "instance",
      values: { notes: "internal trade check", customTag: "M-101" },
    });
    expect(instEdited.ok).toBe(true);
    if (!instEdited.ok) return;
    const evInst = diffElementsForCoordination({
      before: model,
      after: instEdited.model,
      changedIds: instEdited.changedIds,
      removedIds: [],
      sourceLine: "b-mech",
      sourceBranchName: "Mech",
      sourceRevision: 4,
      actor: alex,
      at: new Date(NOW + 4000).toISOString(),
      newEventId: () => "ev-inst",
    });
    const instState = appendCoordinationEvents(areaClaim.state, evInst).state;
    const quietView = buildCoordinationView(instState, {
      line: "b-struct",
      lineName: "Struct",
      actor: sam,
      readableLines: readable,
      nowMs: NOW + 5000,
    });
    expect(quietView.relevantChanges).toHaveLength(0);
  });

  it("keeps a small move of an unconnected part quiet in a preview", () => {
    const alex = human("u-alex", "Alex");
    const sam = human("u-sam", "Sam");
    const readable = new Map<string, string>([
      [MAIN_LINE_ID, "Main"],
      ["b-mech", "Mech"],
      ["b-struct", "Struct"],
    ]);

    let base: ModelState = { ...emptyModel("coord-r14-fields"), settings: DEFAULT_SETTINGS };
    const lvlRes = executeCommand(base, { type: "create_level", levelId: asElementId("lvl-1"), name: "Level 1", elevationMm: 0 });
    expect(lvlRes.ok).toBe(true);
    if (lvlRes.ok) base = lvlRes.model;
    // Preview `evaluateCoordinationForEdit` stays quiet for a 100 mm move on an unconnected part (matching delivery).
    const rtuDef = exampleRooftopUnit();
    let partModel = base;
    const pRes = executeCommand(partModel, {
      type: "place_part",
      partId: asElementId("rtu-move"),
      typeId: "pt-move",
      partType: rtuDef,
      levelId: asElementId("lvl-1"),
      discipline: "mechanical",
      position: { x: 0, y: 0 },
      mark: "RTU-M",
      values: {},
    });
    expect(pRes.ok).toBe(true);
    if (pRes.ok) partModel = pRes.model;
    const moved = executeCommand(partModel, { type: "move_elements", ids: [asElementId("rtu-move")], delta: { x: 100, y: 0 } });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const claim = upsertCoordinationClaim(
      EMPTY_COORDINATION_STATE,
      { line: "b-struct", actor: sam, title: "Level 1 Structure", scope: { disciplines: ["structure"], areas: ["Level 1"] } },
      NOW,
      () => "c-l1",
    );
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    const mechView = buildCoordinationView(claim.state, { line: "b-mech", lineName: "Mech", actor: alex, readableLines: readable, nowMs: NOW });
    const previewMove = evaluateCoordinationForEdit({ view: mechView, model: moved.model, beforeModel: partModel, touchedIds: moved.changedIds });
    expect(previewMove.suggestedImpacts).toHaveLength(0);
  });
});
