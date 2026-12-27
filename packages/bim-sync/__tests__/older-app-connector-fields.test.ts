/**
 * @jest-environment node
 *
 * An older app or script server saves a part type as a whole, after its own
 * command schema has dropped the connector fields it doesn't know. Such a save
 * must not take a connector's role, end type or open-as-designed mark off the
 * stored type. Fails before: the save was committed and the value was gone.
 */
import {
  CONNECTOR_END_TYPES_FEATURE,
  CONNECTOR_ROLE_FEATURE,
  PARTS_CONNECTOR_DISPOSITIONS_FEATURE,
  connectorSchema,
  exampleFloorDrain,
  partTypeDefinitionSchema,
  type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { z } from "zod";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { InMemoryBranchHost, SyncClient, type CommitOutcome } from "../src";
import { avery, settle } from "./support/b8-branch-host";

const TYPE_ID = "floor-drain";
const plain = exampleFloorDrain();
const RICH = { role: "passthrough", endType: "mechanical.flanged", openAsDesigned: true } as const;
type Field = keyof typeof RICH;

/** The floor drain with `fields` set on its first connector. */
function drainWith(fields: Partial<typeof RICH>): PartTypeDefinition {
  return { ...plain, connectors: plain.connectors.map((c, i) => (i === 0 ? { ...c, ...fields } : c)) };
}

/** The part type schema of an app from before `fields`: like any plain object schema, it drops what it doesn't list. */
function olderSchema(fields: readonly Field[]) {
  return partTypeDefinitionSchema.extend({
    connectors: z.array(connectorSchema.omit({
      ...(fields.includes("role") ? { role: true as const } : {}),
      ...(fields.includes("endType") ? { endType: true as const } : {}),
      ...(fields.includes("openAsDesigned") ? { openAsDesigned: true as const } : {}),
    })),
  });
}

/** A host holding the drain, and an app joined to it that doesn't read `missing`. */
async function open(stored: PartTypeDefinition, missing: readonly string[]) {
  const host = await InMemoryBranchHost.start(twoLevels("older-app-connector").head);
  const { hub, store, sequencer } = host.main;
  const current = async (definition: PartTypeDefinition, key: string) => sequencer.submit({
    actor: avery, idempotencyKey: key, baseRevision: (await store.head()).revision, command: { type: "save_part_types", types: [{ typeId: TYPE_ID, definition }] },
  });
  expect(await current(stored, "seed")).toMatchObject({ status: "committed" });
  const outcomes: CommitOutcome[] = [];
  const conn = { id: "older", send: (data: string) => client.receive(data) };
  const toServer = (data: string) => {
    const msg = JSON.parse(data);
    if (msg.type !== "hello") return data;
    return JSON.stringify({ ...msg, protocol: { ...msg.protocol, features: msg.protocol.features.filter((f: string) => !missing.includes(f)) } });
  };
  const client: SyncClient = new SyncClient(
    { send: (data) => void hub.handle(conn, toServer(data)), close: () => hub.leave(conn) },
    avery, { onOutcome: (_request, outcome) => outcomes.push(outcome) }, 60_000, { clientSessionId: "older-session", meter: null },
  );
  hub.join(conn, { actorId: avery.id, canWrite: true });
  client.opened();
  await settle();
  const type = async () => {
    const el = (await store.head()).elements[TYPE_ID];
    if (el?.kind !== "part_type") throw new Error("The part type is missing");
    return el.definition;
  };
  /** Read the type as the server sent it, change it, and save it through the older app's connection. */
  const save = async (change: (definition: PartTypeDefinition) => PartTypeDefinition): Promise<CommitOutcome> => {
    const el = client.view()?.elements[TYPE_ID];
    if (el?.kind !== "part_type") throw new Error("The older app has no part type");
    const sent = client.submit({ type: "save_part_types", types: [{ typeId: TYPE_ID, definition: change(el.definition) }] });
    if (!sent.ok) throw new Error(sent.error.message);
    await settle();
    const outcome = outcomes.at(-1);
    if (!outcome) throw new Error("The save was not answered");
    return outcome;
  };
  const undo = async () => {
    const sent = client.submit({ type: "undo", revision: (await store.head()).revision });
    if (!sent.ok) throw new Error(sent.error.message);
    await settle();
    return outcomes.at(-1);
  };
  return { save, undo, type, current, leave: () => hub.leave(conn) };
}

const renamed = (definition: PartTypeDefinition): PartTypeDefinition => ({ ...definition, description: "Renamed" });
const label = plain.connectors[0]?.label ?? "";

describe("an older app's save of a whole part type", () => {
  it.each([
    { field: "role", feature: CONNECTOR_ROLE_FEATURE, words: "role (passthrough)" },
    { field: "endType", feature: CONNECTOR_END_TYPES_FEATURE, words: "end type (mechanical.flanged)" },
    { field: "openAsDesigned", feature: PARTS_CONNECTOR_DISPOSITIONS_FEATURE, words: "open-as-designed mark" },
  ] as const)("can't drop a connector's $field: the save is refused and names it", async ({ field, feature, words }) => {
    const stored = drainWith({ [field]: RICH[field] });
    const app = await open(stored, [feature]);
    const outcome = await app.save((definition) => olderSchema([field]).parse(renamed(definition)));
    expect(await app.type()).toEqual(stored);
    expect(outcome).toMatchObject({ status: "rejected", error: { code: "invalid_value", elementIds: [TYPE_ID] } });
    if (outcome.status !== "rejected") return;
    expect(outcome.error.message).toContain(`${label}: ${words}`);
    expect(outcome.error.message).toMatch(/Nothing was saved\. Update .* then save again/);
    app.leave();
  });

  it("names every value it would lose, in one message", async () => {
    const app = await open(drainWith(RICH), [CONNECTOR_ROLE_FEATURE, CONNECTOR_END_TYPES_FEATURE, PARTS_CONNECTOR_DISPOSITIONS_FEATURE]);
    const outcome = await app.save((definition) => olderSchema(["role", "endType", "openAsDesigned"]).parse(renamed(definition)));
    expect(outcome.status === "rejected" && outcome.error.message).toContain(`${label}: role (passthrough), end type (mechanical.flanged), open-as-designed mark`);
    app.leave();
  });

  const all = [CONNECTOR_ROLE_FEATURE, CONNECTOR_END_TYPES_FEATURE, PARTS_CONNECTOR_DISPOSITIONS_FEATURE];

  it("goes through when it sends the values back as they were", async () => {
    const app = await open(drainWith(RICH), all);
    expect(await app.save(renamed)).toMatchObject({ status: "committed" });
    expect(await app.type()).toEqual(renamed(drainWith(RICH)));
    app.leave();
  });

  it("goes through on a type that has none of these values, and can still be undone", async () => {
    const app = await open(plain, all);
    expect(await app.save((definition) => olderSchema(["role", "endType", "openAsDesigned"]).parse(renamed(definition)))).toMatchObject({ status: "committed" });
    expect((await app.type()).description).toBe("Renamed");
    expect(await app.undo()).toMatchObject({ status: "committed" });
    expect(await app.type()).toEqual(plain);
    app.leave();
  });

  it("goes through when the person removes the connector itself", async () => {
    const app = await open(drainWith(RICH), all);
    const without = (definition: PartTypeDefinition) => olderSchema(["role", "endType", "openAsDesigned"]).parse({ ...definition, connectors: definition.connectors.slice(1) });
    expect(await app.save(without)).toMatchObject({ status: "committed" });
    app.leave();
  });
});

it("an up-to-date app can still clear these values", async () => {
  const app = await open(drainWith(RICH), []);
  expect(await app.save(() => plain)).toMatchObject({ status: "committed" });
  expect(await app.type()).toEqual(plain);
  app.leave();
});
