/**
 * @jest-environment node
 *
 * A feature the kernel's write gate asks for has to be announced by both the
 * model server and the page. One left out of a list is refused as "an older
 * version" by a server and a page that are both current, so nobody can save it.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import * as kernel from "@permitzip/bim-kernel";
import { activeServiceRegistry, exampleFloorDrain, type Command, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { InMemoryCommitStore, Sequencer, SyncHub, clientProtocol, serverProtocol, type ServerMessage } from "../src";

const GATE = path.join(__dirname, "../../bim-kernel/src/services/write-gate.ts");

/** Every feature constant the gate names. Read from its source, so a new check is covered the day it is written. */
function gateFeatures(): string[] {
  const names = [...new Set(readFileSync(GATE, "utf8").match(/\b[A-Z][A-Z0-9_]*_FEATURE\b/g))];
  const values = new Map<string, unknown>(Object.entries(kernel));
  return names.map((name) => {
    const value = values.get(name);
    if (typeof value !== "string") throw new Error(`The write gate uses ${name}, but the kernel doesn't export it, so the protocol can't announce it.`);
    return value;
  });
}

test("the model server and the page both announce every feature the write gate can ask for", () => {
  // The gate also asks for whatever a service row names, and those rows come from the packs.
  const services = activeServiceRegistry().rows.flatMap((row) => (row.feature ? [row.feature] : []));
  expect(services).toEqual(expect.arrayContaining([kernel.SERVICES_REGISTRY_FEATURE, kernel.ROUTING_PROFILE_FEATURE]));
  const needed = [...new Set([...gateFeatures(), ...services])];
  expect(needed).toContain("parts:connector_values");
  expect(needed.filter((feature) => !serverProtocol().features.includes(feature))).toEqual([]);
  expect(needed.filter((feature) => !clientProtocol().features.includes(feature))).toEqual([]);
});

describe("a part type with more than 64 solids on a model server", () => {
  const solids = (count: number): PartTypeDefinition => ({
    ...exampleFloorDrain(),
    geometry: Array.from({ length: count }, (_, i) => ({ kind: "box" as const, center: [i * 20, 0, 0], size: [10, 10, 10] })),
  });

  async function openModel() {
    const store = new InMemoryCommitStore(createDemoModel("many-solids"));
    const hub = new SyncHub(await Sequencer.start(store));
    const join = async (id: string, without?: string) => {
      const actor = { id, name: id, kind: "human" } as const;
      const messages: ServerMessage[] = [];
      const conn = { id, send: (data: string) => void messages.push(JSON.parse(data) as ServerMessage) };
      hub.join(conn, { actorId: id, canWrite: true });
      const current = clientProtocol();
      const protocol = { ...current, features: current.features.filter((f) => f !== without) };
      await hub.handle(conn, JSON.stringify({ type: "hello", actor, lastRevision: -1, protocol }));
      const save = async (count: number) => {
        const command: Command = { type: "save_part_types", types: [{ typeId: `solids-${count}`, definition: solids(count) }] };
        const idempotencyKey = `${id}-saves-${count}`;
        await hub.handle(conn, JSON.stringify({ type: "command", request: { actor, baseRevision: (await store.head()).revision, command, idempotencyKey } }));
        const reply = messages.find((m) => m.type === "outcome" && m.idempotencyKey === idempotencyKey);
        if (reply?.type !== "outcome") throw new Error("The hub gave no answer");
        return reply.outcome;
      };
      return { save, messages };
    };
    return { store, join };
  }

  it.each([65, 256])("saves %i solids", async (count) => {
    const { store, join } = await openModel();
    const page = await join("avery");
    expect(await page.save(count)).toMatchObject({ status: "committed" });
    const saved = (await store.head()).elements[`solids-${count}`];
    expect(saved?.kind === "part_type" && saved.definition.geometry).toHaveLength(count);
  });

  it("still refuses while an older page is open, and never sends that page a part it can't read", async () => {
    const { join } = await openModel();
    const page = await join("avery");
    await join("older", kernel.PARTS_EXTENDED_GEOMETRY_FEATURE);
    expect(await page.save(64)).toMatchObject({ status: "committed" });
    expect(await page.save(65)).toMatchObject({ status: "rejected", error: { message: expect.stringContaining("64 simple solids") } });

    const later = await openModel();
    expect(await (await later.join("avery")).save(65)).toMatchObject({ status: "committed" });
    const older = await later.join("older", kernel.PARTS_EXTENDED_GEOMETRY_FEATURE);
    expect(older.messages.map((m) => m.type)).toEqual(["denied"]);
  });
});
