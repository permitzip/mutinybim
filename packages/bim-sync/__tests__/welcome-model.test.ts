/** @jest-environment node */
import { asElementId, asRevision, DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { SyncClient, type WelcomeMessage } from "../src";

const actor = { id: "reader", name: "Reader", kind: "human" } as const;
const level = (id: string) => ({
  kind: "level", id: asElementId(id), name: id, elevationMm: 0, version: 1, authoredRev: {},
  partition: { level: id, zone: "west", discipline: "architecture" },
} as const);
const a = level("a"), b = level("b");
const model: ModelState = {
  modelId: "building", revision: asRevision(4), elements: { a, b }, connections: [], settings: DEFAULT_SETTINGS,
};

function page() {
  const onView = jest.fn(), onStatus = jest.fn(), onModelReset = jest.fn(), send = jest.fn();
  const client = new SyncClient({ send, close: jest.fn() }, actor, { onView, onStatus, onModelReset });
  const join = (copy = model, fields: Partial<WelcomeMessage> = {}) => {
    client.closed();
    client.opened();
    client.receive(JSON.stringify({ type: "welcome", model: copy, ...fields }));
    return client.confirmedModel()!;
  };
  return { client, join, onView, onStatus, onModelReset, send };
}

test("an identical welcome still goes live without asking the editor to draw again", () => {
  const { client, join, onView, onStatus } = page();
  try {
    const first = join();
    expect(join()).toBe(first);
    expect(onView).toHaveBeenCalledTimes(1);
    expect(onStatus).toHaveBeenLastCalledWith("live");
    const edited = join({ ...model, revision: asRevision(5), elements: { a, b: { ...b, name: "New" } } });
    expect(edited.elements.a).toBe(first.elements.a);
    expect(edited.elements.b).not.toBe(first.elements.b);
    expect(onView).toHaveBeenCalledTimes(2);
  } finally { client.dispose(); }
});

test("even at the same revision take changed values, key order, deletions and model fields from the wire", () => {
  const { client, join } = page();
  try {
    const first = join();
    const changed = join({ ...model, elements: { a: { ...a, name: "Changed" }, b } });
    expect(changed.elements.a).not.toBe(first.elements.a);
    expect(changed.elements.b).toBe(first.elements.b);
    const { name, ...rest } = b;
    const reordered = { ...model, elements: { b: { name, ...rest }, a } };
    expect(JSON.stringify(join(reordered))).toBe(JSON.stringify(reordered));
    const reversed = { ...model, elements: { b, a } };
    join();
    expect(JSON.stringify(join(reversed))).toBe(JSON.stringify(reversed));
    const settings = { ...model.settings, minStraightMm: 111 };
    expect(join({ ...reversed, settings }).settings).toEqual(settings);
    expect(join({ ...model, elements: { b } }).elements).toEqual({ b });
    expect(join({ ...model, elements: {} }).elements).toEqual({});
  } finally { client.dispose(); }
});

test("a narrower area or lower access cannot keep a formerly visible record", () => {
  const { client, join } = page();
  try {
    join(model, { canWrite: true });
    const limited = join({ ...model, elements: { a } }, { canWrite: false });
    expect(limited.elements).toEqual({ a });
    expect(client.canWrite()).toBe(false);
    join();
    client.setInterest({ areas: [{ level: "b" }] });
    expect(join().elements).toEqual({ b });
  } finally { client.dispose(); }
});

test("keep the reset and branch rebase paths even when records are equal", () => {
  const { client, join, onModelReset } = page();
  try {
    const branch = { branchId: "b", modelId: "building~b", baseModelId: "building", baseRevision: 1,
      name: "Plan", createdBy: actor.id, createdAt: "2026-01-01", state: "open" } as const;
    const copy = { ...model, modelId: branch.modelId };
    const first = join(copy, { branch });
    const rebased = join(copy, { branch: { ...branch, baseRevision: 2 } });
    expect(rebased).toEqual(first);
    expect(rebased).not.toBe(first);
    const reset = join({ ...copy, revision: asRevision(3), elements: { a } }, { branch: { ...branch, baseRevision: 2 } });
    expect(reset.elements).toEqual({ a });
    expect(onModelReset).toHaveBeenCalledWith({ fromRevision: 4, toRevision: 3, droppedEdits: 0 });
  } finally { client.dispose(); }
});

test("replay a pending prediction on the new confirmed head and resend it once", () => {
  const { client, join, send } = page();
  try {
    join();
    client.closed();
    expect(client.submit({ type: "create_level", levelId: "c", name: "C", elevationMm: 4000 }).ok).toBe(true);
    send.mockClear();
    const confirmed = join({ ...model, elements: { a } });
    expect(confirmed.elements).toEqual({ a });
    expect(client.view()?.elements.c).toMatchObject({ name: "C" });
    expect(client.view()?.elements.b).toBeUndefined();
    expect(client.pendingCount()).toBe(1);
    expect(send.mock.calls.filter(([raw]) => raw.includes('"type":"command"'))).toHaveLength(1);
  } finally { client.dispose(); }
});
