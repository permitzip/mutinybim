/**
 * @jest-environment node
 *
 * An add-on's kind names its own connector ends (`coil_in`). A connection on
 * one saved, and then its model couldn't be opened from its rows, because
 * reading accepted only the six built-in names. `drills/parts-store.ts` runs
 * the same round trip on a real Postgres.
 */
import { DEFAULT_SETTINGS, planCommit, withUpgradePolicy, type Changeset, type Command, type Connection, type ModelState } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { COIL_ADD_ON, COIL_ID, withCoil } from "../../drills/coil-add-on";
import { loadHeadTimed, planRuns, type Sql } from "../pg-store";

jest.mock("postgres", () => ({ __esModule: true, default: jest.fn() }), { virtual: true });

const ACTOR = { id: "person-1", name: "Person", kind: "human" as const };

function commit(head: ModelState, recent: Changeset[], command: Command) {
  const request = { idempotencyKey: `k-${head.revision}`, baseRevision: head.revision, actor: ACTOR, command, clientSessionId: "s" };
  const decision = withUpgradePolicy(() => true, () => planCommit(head, [], request, () => "2027-01-01T00:00:00.000Z", recent));
  if (!decision.ok) throw new Error(decision.error.message);
  return decision;
}

/** The rows a change's connections are saved as. */
function savedRows(changeset: Changeset, before: ModelState) {
  const outcome = { status: "committed" as const, revision: changeset.revision, rebased: false };
  const [run] = planRuns([{ idempotencyKey: "k", actorId: ACTOR.id, outcome, changeset, before, after: before }]);
  return [...(run?.added.values() ?? [])];
}

/** Opens a model holding only these connection rows. */
async function open(rows: ReturnType<typeof savedRows>): Promise<readonly Connection[]> {
  const sql = ((strings: TemplateStringsArray) => {
    const text = strings.join("?");
    if (text.includes("from bim.connections")) return Promise.resolve(rows.map(({ id, ...ends }) => ({ connection_id: id, ...ends })));
    return Promise.resolve(text.includes("from bim.models") ? [{ revision: "1", lease_generation: "1", settings: DEFAULT_SETTINGS, epoch: "e" }] : []);
  }) as unknown as Sql;
  return (await loadHeadTimed(sql, "m")).head.model.connections;
}

it("a connection on an add-on's own connector opens as it was saved", async () => {
  const head = withCoil(createDemoModel("m"), "sd-2");
  const { made, rows } = withPackSet(PackSet.create([COIL_ADD_ON]), () => {
    const cut = commit(head, [], { type: "delete_elements", ids: [COIL_ID, "sd-2"], policy: "disconnect" });
    const undone = commit(cut.model, [cut.changeset], { type: "undo", revision: cut.changeset.revision });
    return { made: undone.changeset.addedConnections, rows: savedRows(undone.changeset, cut.model) };
  });
  expect(made?.flatMap((c) => [c.a.end, c.b.end])).toEqual(expect.arrayContaining(["coil_in", "coil_out"]));
  expect(await open(rows)).toEqual(made);
});
