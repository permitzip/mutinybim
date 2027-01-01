/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { asRevision, DEFAULT_SETTINGS, flythroughSchema, type Command, type ViewElement } from "@permitzip/bim-kernel";
import { clientProtocol, InMemoryBranchHost, PROTOCOL_FEATURES, type ServerMessage } from "../src";

test.each(["current", "cuts only", "no cuts"])("SyncHub sends playable saved storyboards to a %s peer", async support => {
  const { main: { hub, sequencer, store } } = await InMemoryBranchHost.start({
    modelId: "tours", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS,
  });
  const actor = { id: "writer", name: "Writer", kind: "human" as const };
  const send = async (command: Command, idempotencyKey: string) =>
    sequencer.submit({ actor, command, idempotencyKey, baseRevision: (await store.head()).revision });
  const shots = [0, 1].map(i => ({ timeSec: i, eyeMm: { x: 0, y: i * 2000, z: 1500 }, targetMm: { x: 0, y: 4000, z: 1500 }, fovDeg: 50 }));
  const cropBox3d = { center: { x: 0, y: 0, z: 1200 }, halfSize: { x: 4000, y: 4000, z: 1200 }, rotationDeg: 0 };
  const plain = { fps: 24, shots: shots.map((s, i) => ({ ...s, cropBox3d, finishReveal: i })) };
  const arrival = flythroughSchema.parse({ fps: 24, shots, sceneEffect: { kind: "arrival", openingId: "door" } });
  const sweep = flythroughSchema.parse({ ...plain, sceneEffect: { kind: "material_sweep" } });
  const expected = support === "current" ? [arrival, sweep] : [undefined, support === "cuts only" ? plain : undefined];
  const saved = { arrival, sweep };
  for (const [viewId, flythrough] of Object.entries(saved)) {
    expect(await send({ type: "create_view", viewId, name: viewId, viewType: "three_d", props: { flythrough } }, viewId))
      .toMatchObject({ status: "committed" });
  }
  const messages: ServerMessage[] = [];
  const peer = { id: "reader", send: (data: string) => messages.push(JSON.parse(data) as ServerMessage) };
  const protocol = clientProtocol();
  const features = protocol.features.filter(f => (support === "current" || f !== PROTOCOL_FEATURES.viewsFlythroughScene)
    && (support !== "no cuts" || f !== PROTOCOL_FEATURES.viewsFlythroughReveal));
  hub.join(peer, { actorId: peer.id, canWrite: false });
  try {
    await hub.handle(peer, JSON.stringify({ type: "hello", actor: { ...actor, id: peer.id }, lastRevision: -1, protocol: { ...protocol, features } }));
    const welcome = messages.find(m => m.type === "welcome");
    if (welcome?.type !== "welcome") throw Error("Missing welcome");
    const track = (el: unknown) => {
      expect(el).toMatchObject({ kind: "view" });
      return (el as ViewElement).props?.flythrough;
    };
    for (const [i, id] of Object.keys(saved).entries()) {
      expect(track(welcome.model.elements[id])).toEqual(expected[i]);
      if (support !== "current") {
        expect(await send({ type: "set_view_properties", viewId: id, props: { flythrough: null } }, "clear-" + id))
          .toMatchObject({ status: "rejected" });
      }
      expect(await send({ type: "rename_view", viewId: id, name: "Updated " + id }, "rename-" + id)).toMatchObject({ status: "committed" });
      await new Promise<void>(resolve => setImmediate(resolve));
      const delta = messages.find(m => m.type === "changeset" && m.changeset.elements.some(el => el.id === id));
      if (delta?.type !== "changeset") throw Error("Missing changeset");
      expect(track(delta.changeset.before?.[id])).toEqual(expected[i]);
      expect(track(delta.changeset.elements.find(el => el.id === id))).toEqual(expected[i]);
      expect(track((await store.head()).elements[id])).toEqual([arrival, sweep][i]);
    }
  } finally {
    hub.leave(peer);
  }
});
