import assert from "node:assert/strict";
import { test } from "node:test";
import { createRooms, MeetingError } from "../room.ts";

const custom = { title: "Workshop", tagline: "Tour the extension", accent: "#00aa55" };
const status = (code: number) => (err: unknown) => err instanceof MeetingError && err.status === code;

function fixture(options = {}) {
  let now = 0;
  const post = createRooms(() => now);
  const created = post("create", options);
  assert.ok("room" in created && created.room);
  const { room, host } = created;
  function join(name = "Visitor", key?: string) {
    const result = post("join", { room, name, host: key ?? null });
    assert.ok("id" in result && result.id);
    return { room, ...result };
  }
  function sync(person: object, params = {}) {
    const result = post("sync", { ...person, signals: [], ack: 0, pose: null, muted: true, ...params });
    assert.ok("peers" in result);
    return result;
  }
  return {
    post,
    room,
    host,
    join,
    sync,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test("invite previews and late joins share the current banner and destination without host secrets", () => {
  const { post, room, host, join, sync } = fixture({ banner: custom });
  assert.deepEqual(post("info", { room }), { banner: custom, stage: "lobby" });
  const owner = join("Sam", host);
  const guest = join("Sam");
  assert.equal(owner.isHost, true);
  assert.equal(guest.isHost, false);
  for (const stage of ["studio", "project", "end"]) {
    assert.throws(() => post("stage", { ...guest, host, isHost: true, stage }), status(403));
    assert.throws(() => post("stage", { ...owner, host: guest.ticket, stage }), status(403));
  }
  post("stage", { ...owner, host, stage: "studio" });
  assert.equal(sync(guest).stage, "studio");
  const late = join();
  assert.equal(late.stage, "studio");
  assert.deepEqual(late.banner, custom);
  post("stage", { ...owner, host, stage: "project" });
  const project = join().stage;
  assert.ok(project.startsWith("project:" + owner.id + ":"));
  assert.deepEqual(post("info", { room }), { banner: custom, stage: project });
  post("leave", owner);
  assert.equal(sync(guest).stage, "lobby");
  assert.throws(() => post("stage", { ...owner, host, stage: "end" }), status(410));
});

test("targeted signaling respects tickets, acknowledgements, stale poses and room isolation", () => {
  const { post, room, host, join, sync, advance } = fixture();
  const a = join("A", host),
    b = join("B"),
    c = join("C");
  const other = post("create", {});
  assert.ok("room" in other && other.room);
  assert.throws(() => sync({ ...b, room: other.room }), status(410));
  assert.throws(() => sync({ ...b, ticket: c.ticket }), status(410));
  const pose = { x: 0, y: 1, z: 2, eyeHeight: 1.65, pitch: 0, yaw: 1 };
  const data = { type: "offer", sdp: "fixture" };
  const signals = [{ to: b.id, data, sender: c.id }];
  sync(a, { signals, pose, muted: false });
  const inbox = sync(b);
  assert.deepEqual(inbox.peers[0], { id: a.id, name: "A", muted: false, pose });
  assert.deepEqual(inbox.signals, [{ id: 1, sender: a.id, payload: data }]);
  assert.deepEqual(sync(c).signals, []);
  assert.deepEqual(sync(b).signals, inbox.signals);
  assert.deepEqual(sync(b, { ack: 1 }).signals, []);
  sync(a, { signals, pose: { ...pose, y: 800 } });
  assert.equal(sync(b).peers[0]?.pose, null);
  post("stage", { room, id: a.id, ticket: a.ticket, host, stage: "studio" });
  sync(c, { stage: "lobby", pose });
  assert.equal(sync(b).peers[1]?.pose, null);
  advance(30_000);
  assert.deepEqual(sync(b).signals, []);
});

test("all eight slots are reusable, host reload rotates tickets, and ended rooms reject the invite", () => {
  const { post, host, room, join, sync } = fixture();
  const a = join("Host", host);
  const guests = Array.from({ length: 7 }, () => join());
  assert.equal(new Set([a, ...guests].map((p) => p.slot)).size, 8);
  assert.throws(() => join(), status(409));
  const reloaded = join("Host", host);
  assert.throws(() => sync(a), status(410));
  const first = guests[0];
  assert.ok(first);
  post("leave", first);
  assert.equal(join().slot, first.slot);
  post("stage", { ...reloaded, host, stage: "end" });
  assert.throws(() => post("info", { room }), status(410));
  assert.throws(() => join(), status(410));
});

test("idle presenter releases the building and absolute expiry closes an active room", () => {
  const { post, host, room, join, sync, advance } = fixture();
  const a = join("Owner", host),
    b = join();
  post("stage", { ...a, host, stage: "project" });
  advance(30_000);
  assert.ok(sync(b).stage.startsWith("project:"));
  advance(15_000);
  assert.equal(sync(b).stage, "lobby");
  assert.throws(() => sync(a), status(410));
  advance(7_200_000 - 45_001);
  const late = join();
  advance(1);
  assert.throws(() => sync(late), status(410));
  assert.throws(() => post("info", { room }), status(410));
});

test("rejects malformed labels, colors, signaling and spoofed actions", () => {
  const { post, join, sync } = fixture();
  for (const field of [
    { title: "" },
    { tagline: "a".repeat(71) },
    { title: "a\u202e" },
    { accent: "url(x)" },
  ]) {
    assert.throws(() => post("create", { banner: { ...custom, ...field } }), status(400));
  }
  assert.throws(() => join("   "), status(400));
  assert.throws(() => post("unknown", { action: "create" }), status(400));
  const a = join(),
    b = join();
  const packet = { to: b.id, data: { type: "offer", sdp: "fixture" } };
  assert.throws(() => sync(a, { signals: Array(13).fill(packet) }), status(400));
  assert.throws(() => sync(a, { signals: [{ to: b.id, data: { type: "unknown" } }] }), status(400));
  assert.deepEqual(sync(b).signals, []);
});

test("per-sender queue budget and the room limit release on expiry", () => {
  const { post, join, sync, advance } = fixture();
  const a = join(),
    b = join();
  const signals = [{ to: b.id, data: { type: "offer", sdp: "x".repeat(18_000) } }];
  for (let i = 0; i < 7; i++) sync(a, { signals });
  assert.throws(() => sync(a, { signals }), status(429));
  assert.equal(sync(b).signals.length, 7);
  advance(30_000);
  sync(a, { signals });
  for (let i = 1; i < 64; i++) post("create", {});
  assert.throws(() => post("create", {}), status(503));
  advance(7_200_000);
  post("create", {});
});
