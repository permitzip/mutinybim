/**
 * SPDX-License-Identifier: Apache-2.0
 * @jest-environment node
 */
/*
 * What a dependency on another branch's work says, and what reviewing it does (#2793).
 */
import { asElementId, MAIN_LINE_ID, type CoordinationState } from "@permitzip/bim-kernel";
import { DECK, deckAt, ROOF, roofAt, RTU, RTU_TYPE, rtuDefinition, rtuWeighs, Stage, STAGE_MODEL, watchRoof, watchWeight } from "./support/coordination-stage";

const drift = (previous: unknown, next: unknown) => expect.objectContaining({ previous, next });

describe("what counts as a change", () => {
  test("another branch's new value shows old and new, and other edits stay quiet", async () => {
    const s = await Stage.open("Mechanical", "Electrical", "Structural");
    await s.save("Structural", watchWeight("load"));
    await s.edit("Electrical", { type: "update_level", levelId: asElementId(ROOF), name: "Roof deck" }, deckAt(1200));
    expect((await s.dep("Structural", "load")).status).toBe("holds");

    await s.edit("Mechanical", rtuWeighs(12400));
    const dep = await s.dep("Structural", "load");
    expect(dep.status).toBe("changed");
    expect(dep.sources).toHaveLength(1);
    expect(dep.sources?.[0]).toMatchObject({ lineName: "Mechanical", drifts: [{ previous: 10800, next: 12400, unit: "lb", label: "Operating weight" }] });

    await s.edit("Mechanical", rtuWeighs(10800));
    expect((await s.dep("Structural", "load")).status).toBe("holds");
  });

  test("a branch's own edits are quiet for its own dependencies", async () => {
    const s = await Stage.open("Structural");
    await s.save("Structural", watchRoof("roof"));
    await s.edit("Structural", roofAt(3300));
    expect((await s.dep("Structural", "roof")).status).toBe("holds");
  });

  test("a new dependency reports a difference that was already there", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.edit("Mechanical", roofAt(3300));
    const saved = await s.save("Structural", watchRoof("roof"));
    expect(saved.view.dependencies[0]).toMatchObject({ status: "changed", baselineDrifts: [{ previous: 3000, next: 3300 }] });
  });

  test("saving without an id says which one it is, what already differs and what it replaces", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.edit("Mechanical", roofAt(3300));
    const first = await s.save("Structural", watchRoof("", { id: undefined }));
    const [dep] = first.view.dependencies;
    expect(first.message).toContain(`Its id is ${dep?.id}.`);
    expect(first.message).toContain(`already differs on "Mechanical"`);
    const again = await s.save("Structural", watchRoof("", { id: undefined, assumption: "Drains sized for this roof height" }));
    expect(again.message).toContain('replaces "Framing sized for this roof height"');
    expect(again.message).toContain(`already differs on "Mechanical"`);
  });

  test("pulling Main in doesn't review what Main changed", async () => {
    const s = await Stage.open("Structural");
    await s.save("Structural", watchRoof("roof"));
    await s.edit("main", roofAt(3300));
    expect((await s.ask("Structural", { type: "branch_rebase" })).type).toBe("branch_rebase_result");
    expect(await s.dep("Structural", "roof")).toMatchObject({ status: "changed", baselineDrifts: [{ previous: 3000, next: 3300 }] });
  });

  test("a branch started from another branch compares Main from where its parent left it", async () => {
    const s = await Stage.open("Mechanical");
    await s.edit("Mechanical", deckAt(1100), deckAt(1200), deckAt(1300));
    await s.edit("main", roofAt(3300));
    await s.branch("Child", "Mechanical");
    const saved = await s.save("Child", watchRoof("roof"), watchRoof("deck", { elementIds: [DECK] }));
    expect(saved.view.dependencies.find((dep) => dep.id === "roof")).toMatchObject({ status: "changed", liveSourceLine: MAIN_LINE_ID });
    expect(saved.view.dependencies.find((dep) => dep.id === "deck")?.status).toBe("holds");
  });

  test("a change that merges here before anyone reviewed it still waits", async () => {
    const s = await Stage.open("Mechanical");
    await s.save("main", watchRoof("roof"));
    await s.edit("Mechanical", roofAt(3300));
    await s.edit("main", roofAt(3300));
    await s.host.registry.markMerged(s.modelId("Mechanical"));
    const dep = await s.dep("main", "roof");
    expect(dep).toMatchObject({ status: "changed", sources: [{ lineName: "Mechanical", drifts: [{ previous: 3000, next: 3300 }] }] });
    await s.review("main", dep, "adopt");
    expect(await s.dep("main", "roof")).toMatchObject({ status: "holds", baseline: { [ROOF]: { elevationMm: 3300 } } });
  });

  test("a type's shape counts as geometry, on the type and on every part of it; a new description or weight doesn't", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural",
      { id: "type", kind: "element", elementIds: [RTU_TYPE], fields: ["geometry"], assumption: "Curb opening fits the unit" },
      { id: "part", kind: "element", elementIds: [RTU], fields: ["geometry"], assumption: "RTU-1 fits the curb" },
      watchWeight("load"),
    );
    const statuses = async () => Object.fromEntries((await s.view("Structural")).dependencies.map((dep) => [dep.id, dep.status]));
    const save = (definition: ReturnType<typeof rtuDefinition>) => s.edit("Mechanical", { type: "save_part_types", types: [{ typeId: RTU_TYPE, definition }] });

    await save({ ...rtuDefinition(), description: "Per submittal 23 74 13-02" });
    expect(await statuses()).toEqual({ type: "holds", part: "holds", load: "holds" });
    await save(rtuDefinition(12400));
    expect(await statuses()).toEqual({ type: "holds", part: "holds", load: "changed" });
    const longer = rtuDefinition();
    await save({ ...longer, typeValues: { ...longer.typeValues, length: 3000 } });
    expect(await statuses()).toEqual({ type: "changed", part: "changed", load: "holds" });
  });

  test("a deleted element is a change, and accepting it is remembered", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchWeight("load"));
    await s.edit("Mechanical", { type: "delete_elements", ids: [RTU], policy: "cascade" });
    const dep = await s.dep("Structural", "load");
    expect(dep).toMatchObject({ status: "changed", baselineDrifts: [{ field: "element", previous: "present", next: "removed" }], livePresence: { [RTU]: false } });
    await s.review("Structural", dep, "adopt");
    expect((await s.dep("Structural", "load")).status).toBe("holds");
    await s.edit("Mechanical", deckAt(1200));
    expect((await s.dep("Structural", "load")).status).toBe("holds");
  });

  test("a value set for the first time is a change, and one cleared is too", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    const saved = await s.save("Structural", { id: "room", kind: "element", elementIds: [RTU], fields: ["room"], assumption: "RTU-1 serves no named room yet" });
    expect(saved.message).toContain('"room" has no value yet');
    await s.edit("Mechanical", { type: "set_parameters", id: asElementId(RTU), scope: "instance", values: { room: "Lobby" } });
    const dep = await s.dep("Structural", "room");
    expect(dep.baselineDrifts).toEqual([drift(null, "Lobby")]);
    await s.review("Structural", dep, "adopt");
    await s.edit("Mechanical", { type: "set_parameters", id: asElementId(RTU), scope: "instance", values: { room: null } });
    expect((await s.dep("Structural", "room")).baselineDrifts).toEqual([drift("Lobby", null)]);
  });
});

describe("what a new dependency watches", () => {
  test("a whole definition is compared value by value", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    const saved = await s.save("Structural", { id: "type", kind: "element", elementIds: [RTU_TYPE], fields: ["definition"], assumption: "Curb carries 2,700 lb a corner" });
    expect(saved.message).toContain("watches every value");
    await s.edit("Mechanical", rtuWeighs(12400));
    expect((await s.dep("Structural", "type")).baselineDrifts).toEqual([expect.objectContaining({ field: "typeValues.weight", previous: 10800, next: 12400, unit: "lb" })]);
  });

  test("a value can be named by its path in the definition", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    const saved = await s.save("Structural", { id: "type", kind: "element", elementIds: [RTU_TYPE], fields: ["definition.typeValues.weight"], assumption: "Curb carries 2,700 lb a corner" });
    expect(saved.message ?? "").not.toContain("no value yet");
    await s.edit("Mechanical", rtuWeighs(12400));
    expect((await s.dep("Structural", "type")).baselineDrifts).toEqual([expect.objectContaining({ previous: 10800, next: 12400, unit: "lb" })]);
  });

  test("naming Main says it leaves out open branches", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    expect((await s.save("Structural", watchWeight("load", { targetLine: "main" }))).message).toContain("Leave targetLine out");
    await s.edit("Mechanical", rtuWeighs(12400));
    expect((await s.dep("Structural", "load")).status).toBe("holds");
  });
});

describe("reviewing", () => {
  test("a reviewed change isn't news again to a claim on the same element", async () => {
    for (const how of ["adopt", "keep"] as const) {
      const s = await Stage.open("Mechanical", "Structural");
      await s.ask("Structural", { type: "coordination_claim_set", claim: { title: "Roof beams under RTU-1", scope: { elementIds: [RTU, RTU_TYPE] } } });
      await s.save("Structural", watchWeight("load"));
      await s.edit("Mechanical", rtuWeighs(12400));
      const news = async () => (await s.view("Structural")).relevantChanges.filter((item) => item.unseen && item.sourceLineName === "Mechanical").length;
      expect(await news()).toBe(1);
      await s.review("Structural", await s.dep("Structural", "load"), how, "Mechanical");
      expect(await news()).toBe(0);
      await s.edit("Mechanical", { type: "set_parameters", id: asElementId(RTU), scope: "instance", values: { room: "Lobby" } });
      expect(await news()).toBe(1);
    }
  });

  test("adopting takes the shown value; keeping leaves yours; either is quiet until the next change", async () => {
    for (const how of ["adopt", "keep"] as const) {
      const s = await Stage.open("Mechanical", "Structural");
      await s.save("Structural", watchRoof("roof"));
      await s.edit("Mechanical", roofAt(3300));
      const reply = await s.review("Structural", await s.dep("Structural", "roof"), how);
      const kept = how === "adopt" ? 3300 : 3000;
      expect(reply.view.dependencies[0]).toMatchObject({ status: "holds", baseline: { [ROOF]: { elevationMm: kept } } });
      await s.edit("Mechanical", roofAt(3600));
      expect((await s.dep("Structural", "roof")).baselineDrifts).toEqual([drift(kept, 3600)]);
    }
  });

  test("a review of values that moved meanwhile is refused", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("roof"));
    await s.edit("Mechanical", roofAt(3300));
    const seen = await s.dep("Structural", "roof");
    await s.edit("Mechanical", roofAt(3600));
    expect(await s.refusal("Structural", s.reviewItem(seen, "adopt"))).toMatch(/changed while you were reviewing/);
    expect(await s.refusal("Structural", s.reviewItem(seen, "keep"))).toMatch(/changed while you were reviewing/);
    // The same guard for a caller who only knows how far it had read.
    expect(await s.refusal("Structural", watchRoof("roof", { reviewFromLine: "Mechanical", expectedEventSeq: seen.evaluatedAtSeq ?? 0 }))).toMatch(/newer cross-branch change/);
  });

  test("reviewing one branch leaves another's change waiting, whichever comes first", async () => {
    const s = await Stage.open("Mechanical", "Electrical", "Structural");
    await s.save("Structural", watchRoof("roof"));
    await s.edit("Mechanical", roofAt(3300));
    const seen = await s.dep("Structural", "roof");
    await s.edit("Electrical", roofAt(3600));
    const reply = await s.review("Structural", seen, "adopt", "Mechanical");
    expect(reply.view.dependencies[0]).toMatchObject({ status: "changed", sources: [{ lineName: "Electrical", drifts: [{ previous: 3300, next: 3600 }] }] });
    await s.review("Structural", await s.dep("Structural", "roof"), "keep", "Electrical");
    expect((await s.dep("Structural", "roof")).status).toBe("holds");
  });

  test("each value keeps the branch it came from", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("both", { elementIds: [ROOF, DECK] }));
    await s.edit("Mechanical", roofAt(3300));
    await s.review("Structural", await s.dep("Structural", "both"), "adopt", "Mechanical");
    await s.edit("main", deckAt(1200));
    await s.review("Structural", await s.dep("Structural", "both"), "adopt", "main");
    expect(await s.dep("Structural", "both")).toMatchObject({ status: "holds", baseline: { [ROOF]: { elevationMm: 3300 }, [DECK]: { elevationMm: 1200 } } });
  });

  test("a branch that agreed with the old value doesn't speak up when you accept a newer one", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("roof"));
    await s.edit("Mechanical", roofAt(3300));
    await s.review("Structural", await s.dep("Structural", "roof"), "adopt");
    await s.edit("main", roofAt(3300));
    await s.edit("Mechanical", roofAt(3600));
    await s.review("Structural", await s.dep("Structural", "roof"), "adopt", "Mechanical");
    expect((await s.dep("Structural", "roof")).status).toBe("holds");
    await s.edit("main", roofAt(3900));
    expect((await s.dep("Structural", "roof")).baselineDrifts).toEqual([drift(3600, 3900)]);
  });

  test("saving it again without naming a branch keeps what was accepted and says how to review", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("roof"));
    await s.edit("Mechanical", roofAt(3300));
    const reply = await s.save("Structural", watchRoof("roof", { assumption: "Joists sized for this roof height" }));
    expect(reply.view.dependencies[0]).toMatchObject({ status: "changed", assumption: "Joists sized for this roof height", baseline: { [ROOF]: { elevationMm: 3000 } } });
    expect(reply.message).toContain('from: "Mechanical"');
  });

  test("a field is the same field by its stored name or its label", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", { id: "unit", kind: "element", elementIds: [RTU], assumption: "RTU-1 as scheduled" });
    await s.edit("Mechanical", rtuWeighs(12400));
    await s.save("Structural", { id: "unit", kind: "element", elementIds: [RTU], assumption: "RTU-1 as scheduled", reviewFromLine: "Mechanical" });
    for (const field of ["Operating weight", "weight", "typeValues.weight"]) {
      const reply = await s.save("Structural", watchWeight("unit", { fields: [field] }));
      expect(reply.view.dependencies[0]).toMatchObject({ status: "holds", baseline: { [RTU]: { [field]: 12400 } } });
    }
    await s.edit("Mechanical", rtuWeighs(13100));
    expect(await s.refusal("Structural", watchWeight("unit", { reviewFromLine: "Mechanical", expectedBaseline: { [RTU]: { "Operating weight": 12400 } } }))).toMatch(/changed while you were reviewing/);
  });

  test("adding to what is watched starts the new part from your own branch and keeps the rest", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("roof"));
    await s.edit("Mechanical", roofAt(3300), deckAt(1200));
    await s.review("Structural", await s.dep("Structural", "roof"), "adopt");
    const reply = await s.save("Structural", watchRoof("roof", { elementIds: [ROOF, DECK] }));
    expect(reply.view.dependencies[0]?.baselineDrifts).toEqual([expect.objectContaining({ elementId: DECK, previous: 1000, next: 1200 })]);
    expect(await s.refusal("Structural", watchRoof("roof", { elementIds: [ROOF, DECK, RTU], reviewFromLine: "Mechanical", keepBaseline: true }))).toMatch(/save that first without reviewFromLine/);
  });

  test("two people saving the same dependency at once never lose what either accepted", async () => {
    const s = await Stage.open("Mechanical", "Electrical", "Structural");
    await s.save("Structural", watchRoof("both", { elementIds: [ROOF, DECK] }));
    await s.edit("Mechanical", roofAt(3300));
    await s.edit("Electrical", deckAt(1200));
    const seen = await s.dep("Structural", "both");
    await Promise.all([s.review("Structural", seen, "adopt", "Mechanical"), s.review("Structural", seen, "adopt", "Electrical")]);
    expect(await s.dep("Structural", "both")).toMatchObject({ status: "holds", baseline: { [ROOF]: { elevationMm: 3300 }, [DECK]: { elevationMm: 1200 } } });
  });
});

describe("handoffs, questions and decisions", () => {
  test("a handoff waits until its own branch is reviewed", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("roof"));
    await s.edit("Mechanical", roofAt(3300));
    await s.handoff("main", "Curb moved 6 in. north");
    await s.review("Structural", await s.dep("Structural", "roof"), "adopt", "Mechanical");
    const dep = await s.dep("Structural", "roof");
    expect(dep).toMatchObject({ status: "changed", sources: [{ line: MAIN_LINE_ID, notes: [{ summary: "Curb moved 6 in. north" }], drifts: [] }], matchingEvents: [{ kind: "handoff_note", summary: "Curb moved 6 in. north" }] });
    await s.review("Structural", dep, "keep", "main");
    expect((await s.dep("Structural", "roof")).status).toBe("holds");
  });

  test("a handoff that lands while you save a review isn't marked read", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("roof"));
    await s.edit("Mechanical", roofAt(3300));
    const seen = await s.dep("Structural", "roof");
    await s.handoff("Mechanical", "Curb needs 14 in. clear");
    await s.review("Structural", seen, "adopt");
    expect(await s.dep("Structural", "roof")).toMatchObject({ status: "changed", baseline: { [ROOF]: { elevationMm: 3300 } }, matchingEvents: [{ summary: "Curb needs 14 in. clear" }] });
  });

  test("every waiting note is shown with its full text before any is marked read", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("roof"));
    const said = Array.from({ length: 7 }, (_, i) => `Curb note ${i + 1}`);
    for (const summary of said) await s.ask("Mechanical", { type: "coordination_handoff", summary, note: `Details of ${summary}`, elementIds: [ROOF] });
    const dep = await s.dep("Structural", "roof");
    expect(dep.sources?.[0]?.notes?.map(({ summary, note }) => [summary, note])).toEqual(said.map((summary) => [summary, `Details of ${summary}`]));
  });

  test("a question watch is about its answer, and an element watch names elements", async () => {
    const s = await Stage.open("Structural");
    expect(await s.refusal("Structural", { id: "q", kind: "question", questionId: "q-curb", elementIds: [ROOF], assumption: "18 in. curb" })).toMatch(/waits for the answer only/);
    expect(await s.refusal("Structural", { id: "e", kind: "element", assumption: "Roof is 3 m up" })).toMatch(/requires elementIds/);
  });

  test("a full branch refuses one more dependency instead of dropping someone's", async () => {
    const s = await Stage.open("Structural");
    for (let part = 0; part < 3; part += 1) await s.save("Structural", ...Array.from({ length: 40 }, (_, i) => watchRoof(`d-${part * 40 + i}`)));
    expect(await s.refusal("Structural", watchRoof("one-more"))).toMatch(/already keeps 120 dependencies/);
    await s.save("Structural", watchRoof("d-0", { assumption: "Reworded" }));
    expect((await s.view("Structural")).dependencies).toHaveLength(120);
  });

  test("a question asked on another branch holds when recorded and changes when it is answered", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.edit("Mechanical", { type: "add_question", questions: [{ questionId: asElementId("q-curb"), number: "Q-1", text: "What curb height?", askOf: "Architecture", anchor: { elementIds: [asElementId(ROOF)] } }] });
    const saved = await s.save("Structural", { id: "curb", kind: "question", questionId: "q-curb", assumption: "18 in. curb" });
    expect(saved.view.dependencies[0]?.status).toBe("holds");
    await s.edit("Mechanical", { type: "answer_question", questionId: asElementId("q-curb"), answer: "24 in.", at: "2026-12-28T01:00:00.000Z" });
    const dep = await s.dep("Structural", "curb");
    expect(dep.baselineDrifts).toEqual(expect.arrayContaining([expect.objectContaining({ field: "answer", next: "24 in." })]));
    await s.review("Structural", dep, "adopt");
    expect((await s.dep("Structural", "curb")).status).toBe("holds");
  });

  test("a confirmed decision stays unread after 500 later updates, until its reader saves it again", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    const proposed = await s.ask("Mechanical", { type: "coordination_decision_propose", title: "Curb height", decision: "18 in. curb", source: { kind: "meeting", title: "OAC 12" } });
    if (proposed.type !== "coordination_state" || !proposed.decision) throw new Error("proposal refused");
    const { id: decisionId, seq } = proposed.decision;
    const item = { id: "curb", kind: "decision" as const, decisionId, assumption: "Waiting for the curb height" };
    expect((await s.save("Structural", item)).view.dependencies[0]?.status).toBe("holds");
    await s.ask("Mechanical", { type: "coordination_decision_confirm", decisionId, outcome: "confirmed", expectedSeq: seq });
    for (let i = 0; i < 510; i += 1) await s.edit("Mechanical", deckAt(1001 + i));
    expect((await s.dep("Structural", "curb")).status).toBe("changed");
    expect((await s.save("Structural", item)).view.dependencies[0]?.status).toBe("holds");
  });

  test("a dependency on something nobody has never holds", async () => {
    const s = await Stage.open("Structural");
    const saved = await s.save("Structural", { id: "gone", kind: "question", questionId: "q-none", assumption: "Answered already" });
    expect(saved.view.dependencies[0]?.status).toBe("unverified");
    expect(saved.message).toContain("stays unverified until it is added");
    expect(await s.refusal("Structural", { id: "d", kind: "decision", decisionId: "dec-none", assumption: "Decided" })).toMatch(/was not found/);
    expect(await s.refusal("Structural", { id: "q", kind: "question", assumption: "Which?" })).toMatch(/requires questionId/);
  });
});

test("a number changed on shared equipment reaches another trade's claim there, with or without a unit, on a floor named either way", async () => {
  const s = await Stage.open();
  await s.edit("main", { type: "update_level", levelId: asElementId(ROOF), name: "Level 2" });
  const plain = rtuDefinition();
  await s.edit("main", { type: "save_part_types", types: [{ typeId: RTU_TYPE, definition: { ...plain, typeParams: (plain.typeParams ?? []).map((param) => (param.name === "weight" ? { ...param, unit: "none" } : param)) } }] });
  await s.branch("Later");
  await s.ask("Later", { type: "coordination_claim_set", claim: { title: "Roof steel", scope: { disciplines: ["structure"], areas: ["2nd floor"] } } });
  await s.edit("main", rtuWeighs(12400));
  expect((await s.view("Later")).relevantChanges[0]).toMatchObject({ matchKind: "claim_scope", unseen: true, event: { deltas: [{ previous: 10800, next: 12400 }] } });
});

describe("where a decision answers its question", () => {
  const ask = (s: Stage, line: string, questionId = "q-curb") => s.edit(line, { type: "add_question", questions: [{ questionId: asElementId(questionId), number: "Q-1", text: "What curb height?", askOf: "Architecture", anchor: { elementIds: [asElementId(ROOF)] } }] });
  const propose = async (s: Stage, line: string, more: { readonly questionLine?: string } = {}) => {
    const reply = await s.ask(line, { type: "coordination_decision_propose", questionId: "q-curb", title: "Curb height", decision: "18 in. curb", source: { kind: "meeting", title: "OAC 12" }, ...more });
    if (reply.type !== "coordination_state" || !reply.decision) throw new Error("reason" in reply ? reply.reason : "refused");
    return reply.decision;
  };
  const answerOn = async (s: Stage, line: string) => {
    const question = (await (await s.served(line)).sequencer.head()).elements["q-curb"];
    return question?.kind === "question" ? question.answer : undefined;
  };

  test("a question from Main is answered on Main, not on the copy this branch started with", async () => {
    const s = await Stage.open();
    await ask(s, "main");
    await s.branch("Mechanical");
    const decision = await propose(s, "Mechanical");
    expect((await s.view("Mechanical")).pendingConfirmations[0]?.questionLineName).toBe("Main");
    const confirmed = await s.ask("Mechanical", { type: "coordination_decision_confirm", decisionId: decision.id, outcome: "confirmed", expectedSeq: decision.seq });
    expect(confirmed).toMatchObject({ type: "coordination_state", message: expect.stringContaining('on "Main"') });
    expect(await answerOn(s, "main")).toContain("18 in. curb");
    expect(await answerOn(s, "Mechanical")).toBeUndefined();
  });

  test("a branch can be named, and one that merged before the decision was confirmed answers where its work went", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await ask(s, "Mechanical");
    await expect(propose(s, "Structural", { questionLine: "Nowhere" })).rejects.toThrow(/not found or is not readable/);
    const decision = await propose(s, "Structural", { questionLine: "mechanical" });
    await ask(s, "main");
    await s.host.registry.markMerged(s.modelId("Mechanical"));
    expect((await s.view("Structural")).pendingConfirmations[0]?.questionLineName).toBe("Main");
    await s.ask("Structural", { type: "coordination_decision_confirm", decisionId: decision.id, outcome: "confirmed", expectedSeq: decision.seq });
    expect(await answerOn(s, "main")).toContain("18 in. curb");
  });

  test("the same question asked on two branches needs one named, and a closed branch says so", async () => {
    const s = await Stage.open("Mechanical", "Electrical", "Structural");
    await ask(s, "Mechanical");
    await ask(s, "Electrical");
    await expect(propose(s, "Structural")).rejects.toThrow(/several branches: "Electrical", "Mechanical".*questionLine/);
    const decision = await propose(s, "Structural", { questionLine: "Mechanical" });
    await s.close("Mechanical");
    const reply = await s.ask("Structural", { type: "coordination_decision_confirm", decisionId: decision.id, outcome: "confirmed", expectedSeq: decision.seq });
    expect(reply).toMatchObject({ type: "request_refused", reason: expect.stringMatching(/"Mechanical" closed without merging.*Reject this proposal/) });
  });
});

const typeWeight = (weight: number, unit: "kg" | "lb") => {
  const definition = rtuDefinition(weight);
  return { type: "save_part_types" as const, types: [{ typeId: RTU_TYPE, definition: { ...definition, typeParams: (definition.typeParams ?? []).map((each) => (each.name === "weight" ? { ...each, unit } : each)) } }] };
};

test("the same number in another unit is a change, shown in both units, for one value or all of them", async () => {
  const s = await Stage.open("Mechanical", "Structural");
  await s.save("Structural", watchWeight("load"), watchWeight("all", { fields: undefined }));
  const early = await s.edit("Mechanical", rtuWeighs(12400)).then(() => s.dep("Structural", "load"));
  await s.edit("Mechanical", typeWeight(12400, "kg"));
  expect(await s.refusal("Structural", s.reviewItem(early, "adopt"))).toContain("changed while you were reviewing");
  await s.edit("Mechanical", typeWeight(10800, "kg"));
  for (const id of ["load", "all"]) {
    const dep = await s.dep("Structural", id);
    expect(dep.sources?.[0]?.drifts).toEqual([expect.objectContaining({ previous: 10800, previousUnit: "lb", next: 10800, unit: "kg" })]);
    await s.review("Structural", dep, "adopt");
    expect((await s.dep("Structural", id)).status).toBe("holds");
  }
  expect((await s.dep("Structural", "load")).baselineFieldMeta?.[RTU]?.weight?.unit).toBe("kg");
});

describe("a review someone else overtook", () => {
  test("never undoes a new branch to watch or new words, and never brings back a removed dependency", async () => {
    const s = await Stage.open("Mechanical", "Electrical", "Structural");
    await s.save("Structural", watchRoof("roof", { targetLine: s.id("Mechanical") }));
    await s.edit("Mechanical", roofAt(3300));
    const old = await s.dep("Structural", "roof");
    await s.save("Structural", watchRoof("roof"));
    expect(await s.refusal("Structural", s.reviewItem(old, "adopt"))).toContain("isn't what you reviewed");
    expect((await s.dep("Structural", "roof")).targetLine).toBeUndefined();

    const before = await s.dep("Structural", "roof");
    await s.save("Structural", watchRoof("roof", { assumption: "Joists sized for this roof height" }));
    expect(await s.refusal("Structural", s.reviewItem(before, "keep"))).toContain("Joists sized for this roof height");

    const last = await s.dep("Structural", "roof");
    await s.ask("Structural", { type: "coordination_dependency_set", items: [], removeIds: ["roof"] });
    expect(await s.refusal("Structural", s.reviewItem(last, "adopt"))).toContain("was removed");
    expect((await s.view("Structural")).dependencies).toEqual([]);
  });

  test("a review written by hand may leave out the branch it watches, which stays", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("roof", { targetLine: s.id("Mechanical") }));
    await s.edit("Mechanical", roofAt(3300));
    await s.save("Structural", watchRoof("roof", { reviewFromLine: "Mechanical", assumption: "Framing checked at 3,300 mm" }));
    expect(await s.dep("Structural", "roof")).toMatchObject({ status: "holds", targetLine: s.id("Mechanical"), baseline: { [ROOF]: { elevationMm: 3300 } } });
  });

  test("another agent of the same person can settle it", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.ask("Structural", { type: "coordination_dependency_set", items: [watchRoof("roof")], onBehalfOfAgent: { agentId: "first", name: "First" } });
    await s.edit("Mechanical", roofAt(3300));
    const reply = await s.ask("Structural", { type: "coordination_dependency_set", items: [s.reviewItem(await s.dep("Structural", "roof"), "keep")], onBehalfOfAgent: { agentId: "second", name: "Second" } });
    expect(reply.type).toBe("coordination_state");
  });
});

test.each(["adopt", "keep"] as const)("after a merge, a later edit here is settled alone (%s) and other accepted values stay", async (how) => {
  const s = await Stage.open("Mechanical", "Electrical");
  await s.save("main", watchRoof("both", { elementIds: [ROOF, DECK] }));
  await s.edit("Mechanical", roofAt(3300));
  await s.edit("Electrical", deckAt(1200));
  for (const line of ["Mechanical", "Electrical"]) await s.review("main", await s.dep("main", "both"), "adopt", line);
  await s.edit("main", roofAt(3300));
  await s.host.registry.markMerged(s.modelId("Mechanical"));
  expect((await s.dep("main", "both")).status).toBe("holds");
  await s.edit("main", roofAt(3400));
  const seen = await s.dep("main", "both");
  await s.review("main", seen, "keep", "main");
  if (how === "adopt") await s.review("main", seen, "adopt", "main");
  expect(await s.dep("main", "both")).toMatchObject({ status: "holds", baseline: { [ROOF]: { elevationMm: how === "adopt" ? 3400 : 3300 }, [DECK]: { elevationMm: 1200 } } });
  // Main's own later edits are quiet once the value is Main's, and news while it is still the merged branch's.
  await s.edit("main", roofAt(3500));
  expect((await s.dep("main", "both")).status).toBe(how === "adopt" ? "holds" : "changed");
});

describe("watching everything after naming one value", () => {
  test("keeps a change that is still waiting, even one already pulled in", async () => {
    const s = await Stage.open("Structural");
    await s.save("Structural", watchRoof("roof"));
    await s.edit("main", roofAt(3600));
    await s.ask("Structural", { type: "branch_rebase" });
    await s.save("Structural", watchRoof("roof", { fields: undefined }));
    expect(await s.dep("Structural", "roof")).toMatchObject({ status: "changed", baselineDrifts: [{ previous: 3000, next: 3600 }] });
  });

  test("keeps the accepted value under the name the whole element uses", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchWeight("load", { fields: ["Operating weight"] }), watchRoof("shape", { fields: ["geometry"] }));
    await s.edit("Mechanical", rtuWeighs(12400));
    await s.review("Structural", await s.dep("Structural", "load"), "adopt");
    await s.save("Structural", watchWeight("load", { fields: undefined }), watchRoof("shape", { fields: undefined }));
    for (const id of ["load", "shape"]) expect(await s.dep("Structural", id)).toMatchObject({ status: "holds" });
  });
});

test.each([["rejected", 0], ["confirmed", 510]] as const)("a %s decision says what became of it, after %i later updates", async (outcome, later) => {
  const s = await Stage.open("Mechanical", "Structural");
  const proposed = await s.ask("Mechanical", { type: "coordination_decision_propose", title: "Curb height", decision: "Use a 20 in. curb", source: { kind: "submittal", title: "RTU-1 submittal" } });
  if (proposed.type !== "coordination_state" || !proposed.decision) throw new Error("Proposal refused");
  const { id, seq } = proposed.decision;
  await s.save("Structural", { id: "curb", kind: "decision", decisionId: id, assumption: "Curb is 20 in." });
  await s.ask("Mechanical", { type: "coordination_decision_confirm", decisionId: id, expectedSeq: seq, outcome, note: "Per the latest submittal" });
  for (let i = 0; i < later; i += 1) await s.edit("Mechanical", deckAt(1001 + i));
  expect(await s.dep("Structural", "curb")).toMatchObject({ status: "changed", outcome: { status: outcome, title: "Curb height", decision: "Use a 20 in. curb", note: "Per the latest submittal", lineName: "Mechanical" } });
}, 60_000);

test("every unread handoff note outlasts 500 later updates", async () => {
  const s = await Stage.open("Mechanical", "Structural");
  await s.save("Structural", watchRoof("roof"));
  for (const text of ["Curb needs 14 in. clear", "Drain moved east"]) await s.handoff("Mechanical", text);
  for (let i = 0; i < 510; i += 1) await s.edit("Mechanical", deckAt(1001 + i));
  expect((await s.dep("Structural", "roof")).sources?.[0]?.notes?.map((note) => note.summary)).toEqual(["Curb needs 14 in. clear", "Drain moved east"]);
}, 60_000);

describe("branches that close or can't be read", () => {
  test("a value from a branch closed without merging is unverified until it is taken back from your own", async () => {
    const s = await Stage.open("Mechanical", "Electrical", "Structural");
    await s.save("Structural", watchRoof("both", { elementIds: [ROOF, DECK] }));
    await s.edit("Mechanical", roofAt(3300));
    await s.edit("Electrical", deckAt(1200));
    await s.review("Structural", await s.dep("Structural", "both"), "adopt", "Mechanical");
    await s.review("Structural", await s.dep("Structural", "both"), "adopt", "Electrical");
    await s.close("Mechanical");
    const dep = await s.dep("Structural", "both");
    expect(dep).toMatchObject({ status: "unverified", closedBaselineLines: [s.id("Mechanical")], recoveryBaseline: { [ROOF]: { elevationMm: 3000 } } });

    // A handoff that arrives while the recovery form is open stays unread.
    await s.handoff("main", "Roof height is under review");
    await s.save("Structural", watchRoof("both", { elementIds: [ROOF, DECK], expectedBaseline: dep.recoveryBaseline ?? {}, expectedEventSeq: dep.evaluatedAtSeq ?? 0 }));
    const recovered = await s.dep("Structural", "both");
    expect(recovered).toMatchObject({ status: "changed", baseline: { [ROOF]: { elevationMm: 3000 }, [DECK]: { elevationMm: 1200 } }, matchingEvents: [{ summary: "Roof height is under review" }] });
    expect(recovered.closedBaselineLines).toBeUndefined();
  });

  test("work that merged is followed to where it landed", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("roof", { targetLine: "Mechanical" }));
    await s.edit("main", roofAt(3300));
    expect((await s.dep("Structural", "roof")).status).toBe("holds");
    await s.host.registry.markMerged(s.modelId("Mechanical"));
    expect(await s.dep("Structural", "roof")).toMatchObject({ status: "changed", liveSourceLine: MAIN_LINE_ID });
  });

  test("a branch you can't open is never named, and a value from it is hidden", async () => {
    const s = await Stage.open("Private", "Structural");
    await s.save("Structural", watchRoof("roof"), watchWeight("load"));
    await s.edit("Private", roofAt(3300));
    await s.review("Structural", await s.dep("Structural", "roof"), "adopt");
    await s.handoff("Private", "Not for everyone", [RTU]);
    s.hide("Private", "Structural");
    const view = await s.view("Structural");
    expect(JSON.stringify(view)).not.toMatch(new RegExp(`Private|${s.id("Private")}|3300|Not for everyone`));
    expect(view.dependencies.map((dep) => [dep.id, dep.status])).toEqual([["roof", "unverified"], ["load", "holds"]]);
    expect(await s.refusal("Structural", watchRoof("roof", { reviewFromLine: "Private" }))).toMatch(/not found or is not readable/);
    await expect(s.view("Structural", "Private")).rejects.toThrow(/not found or is not readable/);
  });

  test("a branch that can't be read leaves the dependency unverified and named", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("roof"));
    await s.edit("Mechanical", deckAt(1200));
    jest.spyOn(console, "error").mockImplementation(() => {});
    const open = s.host.line.bind(s.host);
    s.host.line = (id) => (id === s.id("Mechanical") ? Promise.reject(new Error("disk")) : open(id));
    expect(await s.dep("Structural", "roof")).toMatchObject({ status: "unverified", sources: [{ lineName: "Mechanical", unread: true }] });
    jest.restoreAllMocks();
  });

  test("25 branches changing one value all show, focusLine comes first, and all can be settled", async () => {
    const peers = Array.from({ length: 25 }, (_, i) => `Peer ${i + 1}`);
    const s = await Stage.open("Structural", ...peers);
    await s.save("Structural", watchRoof("roof"));
    for (const [i, peer] of peers.entries()) await s.edit(peer, roofAt(4000 + i));
    const [dep] = (await s.view("Structural", "peer 25")).dependencies;
    expect(dep?.sources).toHaveLength(25);
    expect(dep?.liveSourceLine).toBe(s.id("Peer 25"));
    if (!dep) return;
    for (const peer of peers) await s.review("Structural", dep, "keep", peer);
    expect((await s.dep("Structural", "roof")).status).toBe("holds");
  });
});

describe("the feed and restarts", () => {
  const board = (s: Stage): Promise<CoordinationState> => s.host.registry.coordination(STAGE_MODEL);

  test("an edit the board refused is shared later, in order, and never hidden meanwhile", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("roof"));
    jest.spyOn(console, "error").mockImplementation(() => {});
    const change = s.host.registry.changeCoordination.bind(s.host.registry);
    s.host.registry.changeCoordination = () => Promise.reject(new Error("database is down"));
    await s.edit("Mechanical", roofAt(3300));
    expect(await s.view("Structural")).toMatchObject({ updatesPending: ["Mechanical"], dependencies: [{ status: "changed", baselineDrifts: [{ previous: 3000, next: 3300 }] }] });
    s.host.registry.changeCoordination = change;
    await s.edit("Mechanical", roofAt(3600));
    jest.restoreAllMocks();
    const updates = (await board(s)).events.filter((ev) => ev.sourceLine === s.id("Mechanical"));
    expect(updates.map((ev) => ev.deltas.map((d) => [d.previous, d.next]))).toEqual([[[3000, 3300]], [[3300, 3600]]]);
    expect((await s.view("Structural")).updatesPending).toBeUndefined();
  });

  test("a crash before the board was written loses nothing on Main or on a branch nobody opened", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("both", { elementIds: [ROOF, DECK] }));
    const before = await board(s);
    await s.edit("main", deckAt(1200));
    await s.edit("Mechanical", roofAt(3300));
    await s.restart((saved) => ({ ...saved, registry: { ...saved.registry, coordination: { [STAGE_MODEL]: before } } }));
    const dep = await s.dep("Structural", "both");
    expect(dep.sources?.map((source) => [source.lineName, source.drifts.map((d) => [d.previous, d.next])])).toEqual(expect.arrayContaining([["Main", [[1000, 1200]]], ["Mechanical", [[3000, 3300]]]]));
    expect((await board(s)).events.map((ev) => ev.sourceLine)).toEqual(expect.arrayContaining([MAIN_LINE_ID, s.id("Mechanical")]));
  });

  test("a reader's own acknowledgment is kept across a restart", async () => {
    const s = await Stage.open("Mechanical", "Structural");
    await s.save("Structural", watchRoof("roof"));
    await s.edit("Mechanical", roofAt(3300));
    await s.review("Structural", await s.dep("Structural", "roof"), "keep");
    await s.restart();
    expect(await s.dep("Structural", "roof")).toMatchObject({ status: "holds", baseline: { [ROOF]: { elevationMm: 3000 } } });
  });
});
