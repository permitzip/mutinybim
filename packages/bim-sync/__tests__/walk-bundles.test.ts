/** @jest-environment node */
import type { Actor } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES, SERVER_FEATURES, SyncClient, type Presence, type ServerMessage, type SyncHub, type WalkState } from "../src";
import { WALK_AT_ONCE, WALK_BUNDLE_MS, WALK_FAR_MS, WALK_NEAR_M, WalkBundles } from "../src/walk-bundles";
import { settle, startHost } from "./support/b8-branch-host";

const at = (x: number, more: object = {}): Presence["activity"] => ({ kind: "idle", walk: { x, y: 0, z: 0, yaw: 0, pitch: 0, eyeHeight: 1.65, ...more } });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const truck = (value: 0 | 1, id = "truck"): WalkState => ({ id, use: "drive", value, drive: { pose: { xMm: 1, yMm: 0, headingDeg: 0 }, floor: { backMm: 0, frontMm: 0 } } });

function crowd(hub: SyncHub, n: number, old: ReadonlySet<number> = new Set()) {
  return Array.from({ length: n }, (_, i) => {
    const actor: Actor = { id: `p${i}`, name: `P ${i}`, kind: "human" };
    const heard = new Map<string, Presence["activity"][]>();
    const types: string[] = [];
    const conn = { id: actor.id, send: (data: string) => { types.push((JSON.parse(data) as ServerMessage).type); client.receive(data); } };
    const client: SyncClient = new SyncClient({
      // An older page doesn't say it reads bundles.
      send: (data) => void hub.handle(conn, old.has(i) ? data.replace(`"${PROTOCOL_FEATURES.walkBundles}"`, '"presence:unknown"') : data),
      close: () => hub.leave(conn),
    }, actor, { onPresence: (id, p) => { if (p) heard.set(id, [...heard.get(id) ?? [], p.activity]); } }, 60_000, { modelId: "site-1", meter: null });
    hub.join(conn);
    client.opened();
    return { client, heard, types, count: (type: string) => types.filter((t) => t === type).length };
  });
}
const walks = (list: Presence["activity"][] | undefined) => (list ?? []).flatMap((a) => (a.kind === "idle" && a.walk ? [a.walk] : []));

it("is advertised by the server", () => expect(SERVER_FEATURES).toContain(PROTOCOL_FEATURES.walkBundles));

it("sends each pose at once among a few, and everyone's together among many, however often they speak", async () => {
  const few = crowd((await startHost()).main.hub, WALK_AT_ONCE);
  await settle();
  for (const p of few) p.client.publishPresence(at(1));
  for (const p of few) p.client.publishPresence(at(2));
  await settle();
  expect(few[0]?.count("presence_many")).toBe(0);
  expect(walks(few[0]?.heard.get("p1")).map(({ x }) => x)).toEqual([1, 2].slice(-walks(few[0]?.heard.get("p1")).length));

  const many = crowd((await startHost()).main.hub, 20);
  await settle();
  for (const p of many) p.client.publishPresence(at(1));
  await pause(WALK_BUNDLE_MS * 3);
  const before = many[0]?.types.length ?? 0;
  for (let i = 0; i < 5; i++) for (const p of many) p.client.publishPresence(at(10 + i));
  await pause(WALK_BUNDLE_MS * 3);
  expect((many[0]?.types.length ?? 0) - before).toBeLessThanOrEqual(3);
  for (let i = 1; i < 20; i++) expect(walks(many[0]?.heard.get(`p${i}`)).at(-1)?.x).toBe(14);
  expect(many[0]?.heard.has("p0")).toBe(false);
  for (const p of [...few, ...many]) p.client.dispose();
});

it("never loses what is said once, even to someone far away, and keeps it in order", async () => {
  const people = crowd((await startHost()).main.hub, 12);
  await settle();
  people.forEach((p, i) => p.client.publishPresence(at(i === 0 ? 5000 : i)));
  await pause(WALK_BUNDLE_MS * 2);
  const door = (seq: number) => ({ action: { id: "door", kind: "door", value: seq % 2, seq } });
  for (let seq = 0; seq < 4; seq++) people[1]?.client.publishPresence(at(1, door(seq)));
  people[1]?.client.publishPresence(at(1, { states: [truck(1)] }));
  people[1]?.client.publishPresence(at(1, { states: [truck(0)] }));
  people[1]?.client.publishPresence(at(1.5));
  await pause(WALK_BUNDLE_MS * 3);
  const heard = walks(people[0]?.heard.get("p1"));
  expect(heard.flatMap(({ action }) => (action ? [action.seq] : []))).toEqual([0, 1, 2, 3]);
  expect(heard.flatMap(({ states }) => states ?? [])).toContainEqual(truck(0));
  for (const p of people) p.client.dispose();
});

it("says what someone said last before it says that they left", async () => {
  const people = crowd((await startHost()).main.hub, 12);
  await settle();
  for (const p of people) p.client.publishPresence(at(1));
  await pause(WALK_BUNDLE_MS * 2);
  people[1]?.client.publishPresence(at(1, { states: [truck(1)] }));
  people[1]?.client.publishPresence(at(1, { states: [truck(0)] }));
  people[1]?.client.publishPresence({ kind: "idle" });
  await settle();
  expect(walks(people[0]?.heard.get("p1")).at(-1)?.states).toEqual([truck(0)]);
  expect(people[0]?.heard.get("p1")?.at(-1)).toEqual({ kind: "idle" });
  for (const p of people) p.client.dispose();
});

it("sends a page that doesn't read bundles one pose at a time, as before", async () => {
  const people = crowd((await startHost()).main.hub, 12, new Set([0]));
  await settle();
  for (const p of people) p.client.publishPresence(at(1));
  for (const p of people) p.client.publishPresence(at(2));
  await pause(WALK_BUNDLE_MS * 2);
  expect(people[0]?.count("presence_many")).toBe(0);
  for (let i = 2; i < 12; i++) expect(walks(people[0]?.heard.get(`p${i}`)).at(-1)?.x).toBe(2);
  expect(people[1]?.count("presence_many")).toBeGreaterThan(0);
  for (const p of people) p.client.dispose();
});

it("tells where everything stands to whoever just came, and not to everyone again", async () => {
  const now = jest.spyOn(Date, "now");
  let clock = 1e12;
  now.mockImplementation(() => clock);
  const { hub } = (await startHost()).main;
  const people = crowd(hub, 12);
  await settle();
  for (const p of people.slice(0, 11)) p.client.publishPresence(at(1));
  clock += 10_000;
  people[11]?.client.publishPresence(at(1));
  await settle();
  const all = Array.from({ length: 30 }, (_, i) => truck(0, `t${i}`));
  people[1]?.client.publishPresence(at(1, { states: [truck(1, "mine"), ...all] }));
  await settle();
  clock += 100;
  await pause(WALK_BUNDLE_MS * 3);
  expect(walks(people[11]?.heard.get("p1")).flatMap(({ states }) => states ?? []).length).toBeGreaterThanOrEqual(31);
  expect(walks(people[2]?.heard.get("p1")).flatMap(({ states }) => states ?? []).every(({ id }) => id === "mine")).toBe(true);
  for (const p of people) p.client.dispose();
});

it("keeps ordered greetings, requests and a released grip before the next plain pose", () => {
  const got: number[] = [];
  const bundles = new WalkBundles((_, data) => {
    const { people } = JSON.parse(data) as { people: { presence: Presence }[] };
    got.push(...walks(people.map(({ presence }) => presence.activity)).map(({ x }) => x));
  });
  bundles.reader("a");
  const send = (x: number, extra: object = {}) => {
    const presence: Presence = { actor: { id: "b", name: "B", kind: "human" }, activity: at(x, { orderedWalk: true, ...extra }) };
    bundles.add("b", presence, JSON.stringify({ type: "presence", presence, connectionId: "b" }));
  };
  send(1, { historyRequest: true });
  send(2, { history: [{ id: "door", use: "door", value: 1, seq: 1, order: { at: 10, origin: "b", seq: 1 } }] });
  send(3, { history: [], historyPage: { serial: 2, index: 0, count: 1 } });
  send(4, { climb: null });
  send(5);
  send(6);
  bundles.flush();
  bundles.close();
  expect(got).toEqual([1, 2, 3, 4, 6]);
});

it("tells of someone far off less often, and always ends with where they are", () => {
  let now = 0;
  const got: number[] = [];
  const bundles = new WalkBundles((to, data) => {
    if (to === "a") for (const one of (JSON.parse(data) as { people: { presence: Presence }[] }).people) for (const { x } of walks([one.presence.activity])) got.push(x);
  }, () => now);
  const say = (id: string, x: number) => {
    const presence: Presence = { actor: { id, name: id, kind: "human" }, activity: at(x) };
    bundles.add(id, presence, JSON.stringify({ type: "presence", presence, connectionId: id }));
  };
  bundles.reader("a");
  say("a", 0);
  const far = WALK_NEAR_M + 1;
  for (let i = 1; i <= 100; i++) { now += WALK_BUNDLE_MS; say("b", far + i / 1000); bundles.flush(); }
  const most = (100 * WALK_BUNDLE_MS) / WALK_FAR_MS + 2;
  expect(got.length).toBeLessThanOrEqual(most);
  expect(got.length).toBeGreaterThan(most / 2);
  now += WALK_FAR_MS;
  bundles.flush();
  expect(got.at(-1)).toBe(far + 0.1);
  bundles.close();
});

it("ignores malformed entries in a bundle and still delivers later valid poses", async () => {
  const [page] = crowd((await startHost()).main.hub, 1);
  if (!page) throw new Error("One page expected");
  try {
    await settle();
    const presence = { actor: { id: "p1", name: "P 1", kind: "human" }, activity: at(42) };
    const valid = { type: "presence", connectionId: "p1", presence };
    page.client.receive(JSON.stringify({
      type: "presence_many",
      people: [null, { ...valid, type: "left" }, { ...valid, presence: {} }, valid],
    }));
    expect(walks(page.heard.get("p1")).map(({ x }) => x)).toEqual([42]);
  } finally {
    page.client.dispose();
  }
});
