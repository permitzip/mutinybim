// SPDX-License-Identifier: Apache-2.0
/** A small project on real branches, for coordination tests: a roof, a deck and a rooftop unit on Main, and one branch per trade. */
import { asElementId, dependencyReviewRequest, DEFAULT_SETTINGS, exampleRooftopUnit, MAIN_LINE_ID, type Actor, type CoordinationView, type DependencyViewItem, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { InMemoryBranchHost, SyncClient, type InMemoryHostSnapshot } from "../../src";
import type { PrincipalLineage } from "../../src/authorization";
import type { DependencyInput } from "../../src/branches/coordination-dependencies";

export const STAGE_MODEL = "coord-stage";
export const ROOF = "lvl-roof";
export const DECK = "lvl-deck";
export const RTU = "rtu-1";
export const RTU_TYPE = "acme.rtu";

type Command = Parameters<InMemoryBranchHost["main"]["sequencer"]["submit"]>[0]["command"];
type Message = Parameters<SyncClient["request"]>[0];
export type StateReply = Extract<Awaited<ReturnType<SyncClient["request"]>>, { type: "coordination_state" }>;

export const rtuDefinition = (weight = 10800): PartTypeDefinition => ({ ...exampleRooftopUnit(), typeValues: { ...exampleRooftopUnit().typeValues, weight } });
export const roofAt = (elevationMm: number): Command => ({ type: "update_level", levelId: asElementId(ROOF), elevationMm });
export const deckAt = (elevationMm: number): Command => ({ type: "update_level", levelId: asElementId(DECK), elevationMm });
export const rtuWeighs = (weight: number): Command => ({ type: "set_parameters", id: asElementId(RTU), scope: "type", values: { weight } });

export class Stage {
  private readonly ids = new Map<string, string>([["main", MAIN_LINE_ID]]);
  private readonly hidden = new Map<string, Set<string>>();
  private count = 0;

  private constructor(public host: InMemoryBranchHost) {}

  static async open(...branches: readonly string[]): Promise<Stage> {
    const initial: ModelState = { modelId: STAGE_MODEL, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const stage = new Stage(await InMemoryBranchHost.start(initial));
    await stage.edit("main", { type: "create_level", levelId: asElementId(ROOF), name: "Roof", elevationMm: 3000 });
    await stage.edit("main", { type: "create_level", levelId: asElementId(DECK), name: "Deck", elevationMm: 1000 });
    await stage.edit("main", { type: "place_part", partId: asElementId(RTU), typeId: asElementId(RTU_TYPE), partType: rtuDefinition(), levelId: asElementId(ROOF), position: { x: 1000, y: 2000 }, mark: "RTU-1", values: {} });
    for (const name of branches) await stage.branch(name);
    return stage;
  }

  id(line: string): string {
    const id = this.ids.get(line);
    if (id === undefined) throw new Error(`No branch ${line}`);
    return id;
  }

  modelId(line: string): string {
    return line === "main" ? STAGE_MODEL : `${STAGE_MODEL}~${this.id(line)}`;
  }

  async branch(name: string, from = "main"): Promise<void> {
    const reply = await this.ask(from, { type: "branch_create", name }, { person: "manager" });
    if (reply.type !== "branch_saved") throw new Error(`branch_create refused: ${JSON.stringify(reply)}`);
    this.ids.set(name, reply.branch.branchId);
  }

  async served(line: string) {
    const served = await this.host.open(this.modelId(line));
    if (!served) throw new Error(`${line} isn't served`);
    return served;
  }

  /** Saves edits on a branch and waits until the board has them. */
  async edit(line: string, ...commands: readonly Command[]): Promise<void> {
    const { sequencer } = await this.served(line);
    for (const command of commands) {
      const outcome = await sequencer.submit({ idempotencyKey: `edit-${(this.count += 1)}`, baseRevision: (await sequencer.head()).revision, actor: { id: `${line}-editor`, name: `${line} editor`, kind: "human" }, command });
      if (outcome.status !== "committed") throw new Error(`Edit refused: ${JSON.stringify(outcome)}`);
    }
    await this.shared(line);
  }

  async shared(line: string): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve));
    const feeds: unknown = Reflect.get(this.host, "feeds");
    const feed: unknown = feeds instanceof Map ? feeds.get(this.id(line)) : undefined;
    const settled: unknown = feed && typeof feed === "object" ? Reflect.get(feed, "settled") : undefined;
    if (typeof settled === "function") await settled.call(feed);
  }

  /** From now on, whoever works on `viewer` can't open `line`. */
  hide(line: string, viewer: string): void {
    this.hidden.set(viewer, new Set([...(this.hidden.get(viewer) ?? []), this.id(line)]));
  }

  private lineageOf(viewer: string): PrincipalLineage {
    const id = this.id(viewer);
    return {
      lineageId: id,
      rights: new Map([[id, new Set<"read" | "edit">(["read", "edit"])]]),
      rightsOf: (rows) => new Map(rows.map((row) => [row.lineage.id, new Set<"read" | "edit">(this.hidden.get(viewer)?.has(row.lineage.id) ? [] : ["read", "edit"])])),
    };
  }

  /** One request over a new connection, as the person who works on that branch (or `person`). */
  async ask(line: string, message: Message, as: { readonly person?: string; readonly actor?: Actor } = {}): ReturnType<SyncClient["request"]> {
    const person = as.person ?? `${line}-lead`;
    const actor: Actor = as.actor ?? { id: person, name: person, kind: "human" };
    const { hub } = await this.served(line);
    const conn = { id: `conn-${(this.count += 1)}`, send: (data: string) => client.receive(data) };
    const client: SyncClient = new SyncClient({ send: (data) => void hub.handle(conn, data), close: () => hub.leave(conn) }, actor, {}, 60_000, { clientSessionId: conn.id, meter: null, modelId: STAGE_MODEL });
    hub.join(conn, { actorId: actor.id, canWrite: true, displayName: person, ...(line === "main" ? { canManage: true } : { lineage: this.lineageOf(line) }) });
    client.opened();
    await new Promise<void>((resolve) => setImmediate(resolve));
    try {
      return await client.request(message);
    } finally {
      hub.leave(conn);
    }
  }

  async save(line: string, ...items: readonly DependencyInput[]): Promise<StateReply> {
    const reply = await this.ask(line, { type: "coordination_dependency_set", items: [...items] });
    if (reply.type !== "coordination_state") throw new Error(`Refused: ${"reason" in reply ? reply.reason : reply.type}`);
    return reply;
  }

  async refusal(line: string, ...items: readonly DependencyInput[]): Promise<string> {
    const reply = await this.ask(line, { type: "coordination_dependency_set", items: [...items] });
    if (reply.type !== "request_refused") throw new Error(`Expected a refusal, got ${reply.type}`);
    return reply.reason;
  }

  async view(line: string, focusLine?: string): Promise<CoordinationView> {
    const reply = await this.ask(line, { type: "coordination_read", ...(focusLine ? { focusLine } : {}) });
    if (reply.type !== "coordination_state") throw new Error(`Refused: ${"reason" in reply ? reply.reason : reply.type}`);
    return reply.view;
  }

  async dep(line: string, id: string): Promise<DependencyViewItem> {
    const found = (await this.view(line)).dependencies.find((dep) => dep.id === id);
    if (!found) throw new Error(`${line} has no dependency ${id}`);
    return found;
  }

  /** Reviews a dependency exactly as the editor does: with everything it showed. */
  async review(line: string, seen: DependencyViewItem, how: "adopt" | "keep", from?: string, changes: Partial<DependencyInput> = {}): Promise<StateReply> {
    return this.save(line, this.reviewItem(seen, how, from, changes));
  }

  reviewItem(seen: DependencyViewItem, how: "adopt" | "keep", from?: string, changes: Partial<DependencyInput> = {}): DependencyInput {
    const asked = dependencyReviewRequest(seen, this.id("main"), how === "adopt" ? "theirs" : "ours", from ? this.id(from) : seen.liveSourceLine);
    if (!asked.ok) throw new Error(asked.reason);
    const { elementIds, fields, ...item } = asked.item;
    return { ...item, ...(elementIds ? { elementIds: [...elementIds] } : {}), ...(fields ? { fields: [...fields] } : {}), ...changes };
  }

  async handoff(line: string, summary: string, elementIds: readonly string[] = [ROOF]): Promise<void> {
    const reply = await this.ask(line, { type: "coordination_handoff", summary, elementIds: [...elementIds] });
    if (reply.type !== "coordination_state") throw new Error("Handoff refused");
  }

  async close(line: string): Promise<void> {
    const reply = await this.ask("main", { type: "branch_close", branchId: this.id(line) }, { person: "manager" });
    if (reply.type !== "branch_saved") throw new Error("Close refused");
  }

  /** Starts a new server from what the old one saved. `change` edits the saved copy first, as a crash would. */
  async restart(change: (saved: InMemoryHostSnapshot) => InMemoryHostSnapshot = (saved) => saved): Promise<void> {
    const saved: InMemoryHostSnapshot = JSON.parse(JSON.stringify(await this.host.snapshot()));
    const from = change(saved);
    this.host = await InMemoryBranchHost.start(from.main.head, {}, null, {}, from);
  }
}

export const watchRoof = (id: string, changes: Partial<DependencyInput> = {}): DependencyInput => ({ id, kind: "element", elementIds: [ROOF], fields: ["elevationMm"], assumption: "Framing sized for this roof height", ...changes });
export const watchWeight = (id: string, changes: Partial<DependencyInput> = {}): DependencyInput => ({ id, kind: "element", elementIds: [RTU], fields: ["weight"], assumption: "Roof beams sized for RTU-1", ...changes });
