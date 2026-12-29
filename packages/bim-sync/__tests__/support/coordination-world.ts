// SPDX-License-Identifier: Apache-2.0
/**
 * Independent rules for cross-branch coordination (#2793).
 *
 * `Facts` holds only what a person could know: the value each branch shows, the
 * value someone accepted, what they reviewed, who claimed work first. It never
 * looks at event numbers, history gaps or any other bookkeeping the server
 * keeps, so it can disagree with the server. Every action goes through the real
 * host, sync service and wire protocol.
 *
 * Used by the seeded walk and minimal regressions in
 * `coordination-model.test.ts`, and by the longer model-based search run
 * during development.
 */
import { asElementId, DEFAULT_SETTINGS, MAIN_LINE_ID, type Actor, type CoordinationView, type DependencyViewItem, type ModelState } from "@permitzip/bim-kernel";
import { agentActor, InMemoryBranchHost, SyncClient, type InMemoryHostSnapshot, type SyncHub } from "../../src";
import type { PrincipalLineage } from "../../src/authorization";

export const WORLD_MODEL = "coord-world";
const ROOF = "lvl-roof";
const NOISE = "lvl-noise";
const START_VALUE = 3000;
export const LINES = ["main", "struct", "mech", "elec"] as const;
export type LineKey = (typeof LINES)[number];

export type WorldAction =
  | { readonly op: "edit"; readonly line: LineKey; readonly value: number; readonly publish: "ok" | "fails" }
  | { readonly op: "rename"; readonly line: LineKey; readonly publish: "ok" | "fails" }
  | { readonly op: "watch"; readonly line: LineKey; readonly target?: LineKey }
  | { readonly op: "look"; readonly line: LineKey }
  | { readonly op: "review"; readonly line: LineKey; readonly how: "adopt" | "keep"; readonly seen: "now" | "earlier" }
  | { readonly op: "handoff"; readonly line: LineKey }
  | { readonly op: "claim"; readonly line: LineKey; readonly alternative: boolean }
  | { readonly op: "release"; readonly line: LineKey }
  | { readonly op: "propose" }
  | { readonly op: "watchDecision"; readonly line: LineKey }
  | { readonly op: "confirm" }
  | { readonly op: "ackDecision"; readonly line: LineKey }
  | { readonly op: "close"; readonly line: LineKey }
  | { readonly op: "merge"; readonly line: LineKey }
  | { readonly op: "rebase"; readonly line: LineKey }
  | { readonly op: "hide"; readonly line: LineKey; readonly from: LineKey }
  | { readonly op: "show"; readonly line: LineKey; readonly from: LineKey }
  | { readonly op: "restart"; readonly crash: boolean }
  | { readonly op: "burst"; readonly line: LineKey }
  | { readonly op: "peers"; readonly settleBack: boolean };

/** A broken rule. `rule` is stable, so a search can group and shrink by it. */
export class RuleBroken extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`${rule}: ${detail}`);
    this.name = "RuleBroken";
  }
}

interface LineFacts {
  id: string;
  modelId: string;
  name: string;
  value: number;
  /** The value here when the branch last started from Main or was rebased. */
  forkValue: number;
  open: boolean;
  /** Its work landed on Main. */
  merged?: boolean;
  /** Main was edited after this merged, so what Main shows now may be Main's own doing. Listing it is allowed, not required. */
  editedOver?: boolean;
}

interface WatchFacts {
  target?: string;
  accepted: number;
  /** The branch the accepted value came from. */
  acceptedFrom: string;
  /** What the owner last reviewed on each branch and did not adopt, or adopted. */
  reviewed: Record<string, number>;
  /** Main's value when this branch last agreed with Main, fixed when the watch was recorded. */
  mainAtStart: number;
  /** Branches edited since they were last reviewed. An alert for a value set again is allowed, not required. */
  touched: Set<string>;
  handoffs: Set<string>;
  /** Every note not yet read, by the branch that wrote it. */
  readonly notes: Map<string, string[]>;
  /** Handoffs from Main while this watched one other branch. They count once that branch is part of Main. */
  mainNotes: boolean;
}

interface DecisionFacts {
  id: string;
  seq: number;
  line: string;
  confirmed: boolean;
  watchers: Map<string, "waiting" | "unseen" | "seen">;
}

interface ClaimFacts {
  line: string;
  alternative: boolean;
}

const person: Readonly<Record<LineKey, string>> = { main: "mia", struct: "sam", mech: "alex", elec: "eli" };

const tick = async (): Promise<void> => {
  for (let i = 0; i < 4; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
};

export class CoordinationWorld {
  private readonly lines = new Map<string, LineFacts>();
  private readonly keys = new Map<LineKey, string>();
  private readonly watches = new Map<string, WatchFacts>();
  private readonly earlier = new Map<string, DependencyViewItem>();
  private readonly hidden = new Map<string, Set<string>>();
  private claims: ClaimFacts[] = [];
  private decision: DecisionFacts | null = null;
  private done = { burst: false, peers: false };
  private names = 0;
  private failNext = 0;
  readonly counts: Record<string, number> = {};
  /** Rules a search already found broken, left out so it can look for others. */
  readonly known = new Set<string>();

  private constructor(private host: InMemoryBranchHost) {
    this.wrapStorage();
  }

  static async open(): Promise<CoordinationWorld> {
    const initial: ModelState = { modelId: WORLD_MODEL, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const world = new CoordinationWorld(await InMemoryBranchHost.start(initial));
    world.lines.set(MAIN_LINE_ID, { id: MAIN_LINE_ID, modelId: WORLD_MODEL, name: "Main", value: START_VALUE, forkValue: START_VALUE, open: true });
    world.keys.set("main", MAIN_LINE_ID);
    await world.commit(MAIN_LINE_ID, { type: "create_level", levelId: asElementId(ROOF), name: "Roof", elevationMm: START_VALUE });
    await world.commit(MAIN_LINE_ID, { type: "create_level", levelId: asElementId(NOISE), name: "Noise", elevationMm: 0 });
    for (const key of LINES.slice(1)) world.keys.set(key, await world.branch(`Zq-${key}`));
    return world;
  }

  /** Coordination storage that can refuse the next commit's record, as a database outage would. */
  private wrapStorage(): void {
    const registry = this.host.registry;
    const real = registry.changeCoordination.bind(registry);
    registry.changeCoordination = async (base, change) => {
      if (this.failNext > 0) {
        this.failNext -= 1;
        throw new Error("coordination storage is down");
      }
      return real(base, change);
    };
  }

  private id(key: LineKey): string {
    const id = this.keys.get(key);
    if (!id) throw new Error(`no line ${key}`);
    return id;
  }

  private facts(id: string): LineFacts {
    const line = this.lines.get(id);
    if (!line) throw new Error(`no facts for ${id}`);
    return line;
  }

  private async served(id: string) {
    if (id === MAIN_LINE_ID) return this.host.main;
    const opened = await this.host.open(this.facts(id).modelId);
    if (!opened) throw new Error(`branch ${id} is not served`);
    return opened;
  }

  private async commit(id: string, command: Parameters<InMemoryBranchHost["main"]["sequencer"]["submit"]>[0]["command"]): Promise<void> {
    const { sequencer } = await this.served(id);
    const head = await sequencer.head();
    const outcome = await sequencer.submit({ idempotencyKey: `w-${(this.names += 1)}`, baseRevision: head.revision, actor: { id: "editor", name: "Editor", kind: "human" }, command });
    if (outcome.status !== "committed") throw new Error(`setup edit refused: ${JSON.stringify(outcome)}`);
    await this.published(id);
  }

  private async published(id: string): Promise<void> {
    const publishers: unknown = Reflect.get(this.host, "feeds") ?? Reflect.get(this.host, "publishers");
    const publisher: unknown = publishers instanceof Map ? publishers.get(id) : undefined;
    await tick();
    if (publisher && typeof publisher === "object") {
      const settled: unknown = Reflect.get(publisher, "settled");
      if (typeof settled === "function") await settled.call(publisher);
    }
  }

  private async branch(name: string): Promise<string> {
    const main = this.facts(MAIN_LINE_ID);
    const reply = await this.ask(MAIN_LINE_ID, "human", { type: "branch_create", name });
    if (reply.type !== "branch_saved") throw new Error("branch_create refused");
    const { branchId, modelId } = reply.branch;
    this.lines.set(branchId, { id: branchId, modelId, name, value: main.value, forkValue: main.value, open: true });
    return branchId;
  }

  private readable(viewer: string, id: string): boolean {
    return !this.hidden.get(viewer)?.has(id);
  }

  private principal(viewer: string): PrincipalLineage {
    const hiddenIds = () => this.hidden.get(viewer) ?? new Set<string>();
    return {
      lineageId: viewer,
      rights: new Map([[viewer, new Set<"read" | "edit">(["read", "edit"])]]),
      rightsOf: (rows) => {
        const out = new Map<string, ReadonlySet<"read" | "edit" | "manage">>();
        for (const row of rows) out.set(row.lineage.id, hiddenIds().has(row.lineage.id) ? new Set() : new Set(["read", "edit"]));
        return out;
      },
    };
  }

  private personOf(id: string): string {
    for (const [key, lineId] of this.keys) if (lineId === id) return person[key];
    return "peer";
  }

  /** One request on a new connection, so nothing depends on a client that stayed connected. */
  private async ask(id: string, as: "agent" | "human", message: Parameters<SyncClient["request"]>[0]): ReturnType<SyncClient["request"]> {
    const who = this.personOf(id);
    const actor: Actor = as === "agent" ? agentActor(who, `${who}-agent`, `${who}'s agent`) : { id: who, name: who, kind: "human" };
    const hub: SyncHub = (await this.served(id)).hub;
    const name = `c-${(this.names += 1)}`;
    const conn = { id: name, send: (data: string) => client.receive(data) };
    const client: SyncClient = new SyncClient({ send: (data) => void hub.handle(conn, data), close: () => hub.leave(conn) }, actor, {}, 60_000, { clientSessionId: name, meter: null, modelId: WORLD_MODEL });
    hub.join(conn, { actorId: actor.id, canWrite: true, displayName: who, ...(id === MAIN_LINE_ID ? { canManage: true } : { lineage: this.principal(id) }) });
    client.opened();
    await tick();
    try {
      return await client.request(message);
    } finally {
      hub.leave(conn);
    }
  }

  private async view(id: string): Promise<CoordinationView> {
    const before = await this.recorded();
    const reply = await this.ask(id, "agent", { type: "coordination_read" });
    if (reply.type !== "coordination_state") throw new RuleBroken("read-answers", JSON.stringify(reply));
    if (before !== (await this.recorded())) this.impureRead = true;
    return reply.view;
  }

  /** Everything people and agents put on the board. The feed is left out: a late edit can be shared at any moment. */
  private async recorded(): Promise<string> {
    const { claims, dependencies, decisions, cursors } = await this.host.registry.coordination(WORLD_MODEL);
    return JSON.stringify({ claims, dependencies, decisions, cursors });
  }

  private impureRead = false;

  private openEditable(): LineKey[] {
    return LINES.filter((key) => this.facts(this.id(key)).open);
  }

  /** Every action that makes sense now. Deterministic order, so a seed replays. */
  choices(boundaries = false): { readonly action: WorldAction; readonly weight: number }[] {
    const out: { action: WorldAction; weight: number }[] = [];
    const add = (action: WorldAction, weight = 2) => out.push({ action, weight });
    for (const line of this.openEditable()) {
      const id = this.id(line);
      for (const value of [3000, 3300, 3600]) {
        if (value === this.facts(id).value) continue;
        add({ op: "edit", line, value, publish: "ok" }, 3);
        add({ op: "edit", line, value, publish: "fails" }, 1);
      }
      add({ op: "rename", line, publish: "ok" }, 1);
      const watch = this.watches.get(id);
      if (!watch) {
        add({ op: "watch", line }, 5);
        if (line === "elec" && this.facts(this.id("mech")).open && this.readable(id, this.id("mech"))) add({ op: "watch", line, target: "mech" }, 2);
      } else {
        add({ op: "look", line }, 1);
        for (const how of ["adopt", "keep"] as const) {
          add({ op: "review", line, how, seen: "now" }, 4);
          if (this.earlier.has(id)) add({ op: "review", line, how, seen: "earlier" }, 2);
        }
      }
      add({ op: "handoff", line }, 2);
      if (!this.claims.some((c) => c.line === id)) {
        add({ op: "claim", line, alternative: false }, 1);
        add({ op: "claim", line, alternative: true }, 1);
      } else add({ op: "release", line }, 1);
      if (this.decision && !this.decision.watchers.has(id) && this.decision.line !== id && this.readable(id, this.decision.line)) add({ op: "watchDecision", line }, 4);
      if (this.decision?.watchers.get(id) === "unseen") add({ op: "ackDecision", line }, 1);
      if (line !== "main") {
        add({ op: "close", line }, 1);
        add({ op: "merge", line }, 1);
        const here = this.facts(id);
        const main = this.facts(MAIN_LINE_ID);
        if (here.value === here.forkValue || main.value === here.forkValue) add({ op: "rebase", line }, 1);
      }
      if (line !== "main") {
        for (const other of LINES) {
          if (other === line || other === "main") continue;
          add(this.readable(id, this.id(other)) ? { op: "hide", line: other, from: line } : { op: "show", line: other, from: line }, 1);
        }
      }
    }
    if (!this.decision && this.facts(this.id("mech")).open) add({ op: "propose" }, 3);
    if (this.decision && !this.decision.confirmed && this.facts(this.id("mech")).open) add({ op: "confirm" }, 3);
    add({ op: "restart", crash: true }, 1);
    add({ op: "restart", crash: false }, 1);
    if (boundaries && !this.done.burst) for (const line of this.openEditable()) add({ op: "burst", line }, 2);
    if (boundaries && !this.done.peers) {
      add({ op: "peers", settleBack: true }, 1);
      add({ op: "peers", settleBack: false }, 1);
    }
    return out;
  }

  async act(action: WorldAction): Promise<void> {
    this.counts[action.op] = (this.counts[action.op] ?? 0) + 1;
    switch (action.op) {
      case "edit": {
        const id = this.id(action.line);
        if (action.publish === "fails") this.failNext = 1;
        await this.commit(id, { type: "update_level", levelId: asElementId(ROOF), elevationMm: action.value });
        this.failNext = 0;
        this.changed(id, action.value);
        if (id === MAIN_LINE_ID) for (const line of this.lines.values()) if (line.merged) line.editedOver = true;
        return;
      }
      case "rename": {
        await this.commit(this.id(action.line), { type: "update_level", levelId: asElementId(ROOF), name: `Roof ${(this.names += 1)}` });
        return;
      }
      case "watch":
        return this.watch(action.line, action.target);
      case "look": {
        const dep = this.element(await this.view(this.id(action.line)));
        if (dep) this.earlier.set(this.id(action.line), dep);
        return;
      }
      case "review":
        return this.review(this.id(action.line), action.how, action.seen);
      case "handoff": {
        const id = this.id(action.line);
        const summary = `Roof curb moved ${(this.names += 1)}`;
        const reply = await this.ask(id, "agent", { type: "coordination_handoff", summary, elementIds: [ROOF] });
        if (reply.type !== "coordination_state") throw new RuleBroken("handoff-accepted", JSON.stringify(reply));
        for (const [owner, watch] of this.watches) {
          if (owner === id) continue;
          watch.notes.set(id, [...(watch.notes.get(id) ?? []), summary]);
          if (watch.target === undefined || this.now(watch.target) === id) watch.handoffs.add(id);
          else if (id === MAIN_LINE_ID) watch.mainNotes = true;
        }
        return;
      }
      case "claim": {
        const id = this.id(action.line);
        const reply = await this.ask(id, "agent", { type: "coordination_claim_set", claim: { title: "Roof framing", scope: { disciplines: ["structure"], areas: ["Roof"] }, ...(action.alternative ? { role: "alternative" } : {}) } });
        if (reply.type !== "coordination_state") throw new RuleBroken("claim-accepted", JSON.stringify(reply));
        this.claims.push({ line: id, alternative: action.alternative });
        return;
      }
      case "release": {
        const id = this.id(action.line);
        await this.ask(id, "agent", { type: "coordination_claim_set", claim: null });
        this.claims = this.claims.filter((c) => c.line !== id);
        return;
      }
      case "propose": {
        const line = this.id("mech");
        const reply = await this.ask(line, "agent", { type: "coordination_decision_propose", title: "Curb height", decision: "Use an 18 in. curb", source: { kind: "meeting", title: "Coordination meeting 4" }, affectsDisciplines: ["structure"] });
        if (reply.type !== "coordination_state" || !reply.decision) throw new RuleBroken("proposal-accepted", JSON.stringify(reply));
        this.decision = { id: reply.decision.id, seq: reply.decision.seq, line, confirmed: false, watchers: new Map() };
        return;
      }
      case "watchDecision": {
        if (!this.decision) return;
        const id = this.id(action.line);
        const reply = await this.ask(id, "agent", { type: "coordination_dependency_set", items: [{ id: `dec-${id}`, kind: "decision", decisionId: this.decision.id, assumption: "Waiting for the curb decision" }] });
        if (reply.type !== "coordination_state") throw new RuleBroken("decision-watch-accepted", JSON.stringify(reply));
        this.decision.watchers.set(id, this.decision.confirmed ? "seen" : "waiting");
        return;
      }
      case "confirm": {
        if (!this.decision) return;
        const asAgent = await this.ask(this.decision.line, "agent", { type: "coordination_decision_confirm", decisionId: this.decision.id, expectedSeq: this.decision.seq, outcome: "confirmed" });
        if (asAgent.type !== "request_refused") throw new RuleBroken("only-a-person-confirms", "an agent confirmed its own proposal");
        const reply = await this.ask(this.decision.line, "human", { type: "coordination_decision_confirm", decisionId: this.decision.id, expectedSeq: this.decision.seq, outcome: "confirmed" });
        if (reply.type !== "coordination_state") throw new RuleBroken("confirmation-accepted", JSON.stringify(reply));
        this.decision.confirmed = true;
        for (const [id, state] of this.decision.watchers) if (state === "waiting") this.decision.watchers.set(id, "unseen");
        return;
      }
      case "ackDecision": {
        if (!this.decision) return;
        const id = this.id(action.line);
        if (!this.readable(id, this.decision.line)) return;
        const seen = (await this.view(id)).dependencies.find((d) => d.kind === "decision");
        const reply = await this.ask(id, "agent", { type: "coordination_dependency_set", items: [{ id: `dec-${id}`, kind: "decision", decisionId: this.decision.id, assumption: "Curb decision read", ...(seen?.evaluatedAtSeq !== undefined ? { expectedEventSeq: seen.evaluatedAtSeq } : {}) }] });
        if (reply.type !== "coordination_state") throw new RuleBroken("decision-review-accepted", JSON.stringify(reply));
        this.decision.watchers.set(id, "seen");
        return;
      }
      case "close": {
        const id = this.id(action.line);
        const reply = await this.ask(MAIN_LINE_ID, "human", { type: "branch_close", branchId: id });
        if (reply.type !== "branch_saved") throw new Error("branch_close refused");
        this.facts(id).open = false;
        this.claims = this.claims.filter((c) => c.line !== id);
        return;
      }
      case "merge": {
        const id = this.id(action.line);
        const here = this.facts(id);
        if (here.value !== here.forkValue && here.value !== this.facts(MAIN_LINE_ID).value) {
          await this.commit(MAIN_LINE_ID, { type: "update_level", levelId: asElementId(ROOF), elevationMm: here.value });
          this.changed(MAIN_LINE_ID, here.value);
        }
        await this.host.registry.markMerged(here.modelId);
        here.open = false;
        here.merged = true;
        for (const watch of this.watches.values()) for (const each of [id, MAIN_LINE_ID]) watch.touched.add(each);
        this.claims = this.claims.filter((c) => c.line !== id);
        for (const [owner, watch] of this.watches) if (watch.target === id && watch.mainNotes && owner !== MAIN_LINE_ID) watch.handoffs.add(MAIN_LINE_ID);
        return;
      }
      case "rebase": {
        const id = this.id(action.line);
        const reply = await this.ask(id, "human", { type: "branch_rebase" });
        if (reply.type !== "branch_rebase_result") throw new Error(`branch_rebase refused: ${JSON.stringify(reply)}`);
        if (reply.status !== "rebased" && reply.status !== "up_to_date") return;
        const here = this.facts(id);
        const main = this.facts(MAIN_LINE_ID);
        if (here.value === here.forkValue) here.value = main.value;
        here.forkValue = main.value;
        for (const watch of this.watches.values()) watch.touched.add(id);
        return;
      }
      case "hide":
      case "show": {
        const from = this.id(action.from);
        const set = this.hidden.get(from) ?? new Set<string>();
        if (action.op === "hide") set.add(this.id(action.line));
        else set.delete(this.id(action.line));
        this.hidden.set(from, set);
        return;
      }
      case "restart": {
        const graceful = await this.host.snapshot();
        const saved: InMemoryHostSnapshot = action.crash ? { ...graceful, registry: this.host.registry.snapshot() } : graceful;
        const plain: InMemoryHostSnapshot = JSON.parse(JSON.stringify(saved));
        this.host = await InMemoryBranchHost.start(plain.main.head, {}, null, {}, plain);
        this.wrapStorage();
        return;
      }
      case "burst": {
        this.done.burst = true;
        for (let i = 0; i < 505; i += 1) await this.quickRename(this.id(action.line));
        await this.published(this.id(action.line));
        return;
      }
      case "peers": {
        this.done.peers = true;
        for (let i = 0; i < 25; i += 1) {
          const id = await this.branch(`Zq-peer-${i}`);
          await this.commit(id, { type: "update_level", levelId: asElementId(ROOF), elevationMm: 3900 + i });
          this.changed(id, 3900 + i);
          if (!action.settleBack) continue;
          const back = this.facts(id).forkValue;
          await this.commit(id, { type: "update_level", levelId: asElementId(ROOF), elevationMm: back });
          this.changed(id, back);
        }
        return;
      }
    }
  }

  private async quickRename(id: string): Promise<void> {
    const { sequencer } = await this.served(id);
    const head = await sequencer.head();
    await sequencer.submit({ idempotencyKey: `b-${(this.names += 1)}`, baseRevision: head.revision, actor: { id: "editor", name: "Editor", kind: "human" }, command: { type: "update_level", levelId: asElementId(NOISE), name: `Noise ${this.names}` } });
  }

  private changed(id: string, value: number): void {
    this.facts(id).value = value;
    for (const watch of this.watches.values()) watch.touched.add(id);
  }

  private async watch(line: LineKey, target?: LineKey): Promise<void> {
    const id = this.id(line);
    const targetId = target ? this.id(target) : undefined;
    const reply = await this.ask(id, "agent", { type: "coordination_dependency_set", items: [{ id: `dep-${id}`, kind: "element", elementIds: [ROOF], fields: ["elevationMm"], assumption: "Framing sized for this roof height", ...(targetId ? { targetLine: targetId } : {}) }] });
    if (reply.type !== "coordination_state") throw new RuleBroken("watch-accepted", JSON.stringify(reply));
    const from = targetId ?? id;
    this.watches.set(id, {
      ...(targetId ? { target: targetId } : {}),
      accepted: this.facts(from).value,
      acceptedFrom: from,
      reviewed: {},
      mainAtStart: this.facts(id).forkValue,
      touched: new Set(),
      handoffs: new Set(),
      notes: new Map(),
      mainNotes: false,
    });
  }

  private async review(id: string, how: "adopt" | "keep", seen: "now" | "earlier"): Promise<void> {
    const watch = this.watches.get(id);
    if (!watch) return;
    const dep = seen === "now" ? this.element(await this.view(id)) : this.earlier.get(id);
    if (!dep || dep.status !== "changed") return;
    const source = dep.liveSourceLine ?? dep.matchingEvents.at(-1)?.sourceLine;
    if (!source || (source === id && (how === "keep" || this.now(watch.acceptedFrom) !== id))) return;
    if (seen === "earlier" && (!this.readable(id, source) || !this.facts(source).open)) return;
    const shown = dep.liveBaseline?.[ROOF]?.elevationMm;
    const reply = await this.ask(id, "agent", {
      type: "coordination_dependency_set",
      items: [{
        id: `dep-${id}`, kind: "element", elementIds: [ROOF], fields: ["elevationMm"], assumption: "Reviewed roof height", reviewFromLine: source,
        ...(watch.target ? { targetLine: watch.target } : {}),
        ...(dep.evaluatedAtSeq !== undefined ? { expectedEventSeq: dep.evaluatedAtSeq } : {}),
        ...(dep.liveBaseline ? { expectedBaseline: dep.liveBaseline } : {}),
        ...(dep.livePresence ? { expectedPresence: dep.livePresence } : {}),
        ...(how === "keep" ? { keepBaseline: true } : {}),
      }],
    });
    if (reply.type !== "coordination_state") {
      if (seen === "now") throw new RuleBroken("current-review-accepted", `reviewing ${source} from ${id} was refused: ${JSON.stringify(reply)}`);
      return;
    }
    if (seen === "earlier" && typeof shown === "number" && shown !== this.facts(source).value) throw new RuleBroken("stale-review-refused", `${id} saved ${shown} from ${source}, which now shows ${this.facts(source).value}`);
    // Taking a branch's value takes it even when it was only noted before.
    if (how === "adopt" && typeof shown === "number" && (source === id || (this.setThere(watch, source) && (!this.facts(source).merged || shown === this.facts(id).value)))) {
      const quiet = [...this.lines.keys()].filter((each) => each !== id && each !== source && !this.outstanding(id, watch, each) && this.readable(id, each));
      watch.accepted = shown;
      watch.acceptedFrom = this.now(source);
      // A branch that agreed with the old value has nothing new to say.
      for (const each of quiet) if (this.outstanding(id, watch, each)) watch.reviewed[each] = this.facts(each).value;
    }
    if (typeof shown === "number") {
      watch.reviewed[source] = shown;
      watch.touched.delete(source);
    }
    // A handoff sent after an earlier look was not part of what the person saw.
    if (seen === "now") for (const each of [...watch.handoffs]) if (each === source || (source !== id && this.now(each) === source)) {
      watch.handoffs.delete(each);
      watch.notes.delete(each);
    }
    if (seen === "earlier" && dep.sources?.some((each) => each.line === source && each.notes)) for (const each of watch.handoffs) if (each === source || this.now(each) === source) this.unsureHandoff.add(`${id}:${each}`);
  }

  private readonly unsureHandoff = new Set<string>();

  private element(view: CoordinationView): DependencyViewItem | undefined {
    return view.dependencies.find((d) => d.kind === "element");
  }

  /** Whether `source` holds a value its own people set, that the watch's owner has neither accepted nor reviewed. */
  private outstanding(owner: string, watch: WatchFacts, source: string): boolean {
    const line = this.lines.get(source);
    if (!line || !this.readable(owner, source) || line.value === watch.reviewed[source]) return false;
    if (source === owner) return watch.acceptedFrom !== owner && this.now(watch.acceptedFrom) === owner && this.readable(owner, watch.acceptedFrom) && line.value !== watch.accepted;
    // Merged here before anyone reviewed it, and still what this branch shows.
    if (line.merged && owner === MAIN_LINE_ID) return line.value === this.facts(owner).value && this.setThere(watch, source);
    return line.open && this.setThere(watch, source);
  }

  /** Whether `source` shows something other than the accepted value because its own people set it. */
  private setThere(watch: WatchFacts, source: string): boolean {
    const line = this.facts(source);
    if (watch.target !== undefined && this.now(watch.target) !== source) return false;
    if (line.value === watch.accepted) return false;
    if (watch.target !== undefined || this.now(watch.acceptedFrom) === source) return true;
    return source === MAIN_LINE_ID ? line.value !== watch.mainAtStart : line.value !== line.forkValue;
  }

  /** The branch that has this one's work now. */
  private now(id: string): string {
    return this.facts(id).merged ? MAIN_LINE_ID : id;
  }

  private broken(rule: string, detail: string): void {
    if (!this.known.has(rule)) throw new RuleBroken(rule, detail);
  }

  /** Checks every watching branch's own answer against the facts. */
  async check(): Promise<void> {
    this.impureRead = false;
    for (const key of this.openEditable()) {
      const id = this.id(key);
      const interested = this.watches.has(id) || this.decision?.watchers.has(id) || this.claims.length > 0;
      if (!interested) continue;
      const view = await this.view(id);
      this.checkPrivacy(id, view);
      this.checkClaims(id, view);
      this.checkElement(id, view);
      this.checkDecision(id, view);
    }
    if (this.impureRead) this.broken("reads-write-nothing", "reading the board changed the stored record");
  }

  private checkPrivacy(viewer: string, view: CoordinationView): void {
    const text = JSON.stringify(view);
    for (const hiddenId of this.hidden.get(viewer) ?? []) {
      const { name } = this.facts(hiddenId);
      if (text.includes(hiddenId) || text.includes(`"${name}"`)) this.broken("hidden-stays-hidden", `${viewer} can see ${name}`);
    }
  }

  private checkClaims(viewer: string, view: CoordinationView): void {
    const visible = this.claims.filter((c) => c.line === viewer || this.readable(viewer, c.line));
    const lead = visible.find((c) => !c.alternative);
    const shown = view.claims.filter((c) => c.status !== "done");
    if (shown.length !== visible.length) this.broken("claims-visible", `${viewer} sees ${shown.length} claims, expected ${visible.length}`);
    for (const claim of visible) {
      const item = shown.find((c) => c.line === claim.line);
      const role = claim.alternative ? "alternative" : claim === lead ? "lead" : "supporting";
      if (item?.role !== role) this.broken("first-claimant-leads", `${viewer} sees ${item?.role} for ${claim.line}, expected ${role}`);
    }
  }

  private checkElement(id: string, view: CoordinationView): void {
    const watch = this.watches.get(id);
    if (!watch) return;
    const dep = this.element(view);
    if (!dep) return this.broken("watch-kept", `${id} lost its dependency`);
    const outstanding = [...this.lines.keys()].filter((source) => this.outstanding(id, watch, source));
    const waiting = outstanding.filter((source) => !this.facts(source).editedOver);
    const usable = (source: string) => source === id || (this.readable(id, source) && this.facts(this.now(source)).open);
    const sourcesUsable = usable(watch.acceptedFrom) && (watch.target === undefined || usable(watch.target));
    const handoffs = [...watch.handoffs].filter((source) => usable(source) && !this.unsureHandoff.has(`${id}:${source}`));
    const say = `${id} says ${dep.status}; accepted ${watch.accepted} from ${watch.acceptedFrom}; waiting: ${waiting.map((s) => `${s}=${this.facts(s).value}`).join(", ") || "nothing"}`;

    if (waiting.length > 0 && dep.status === "holds") this.broken("change-never-hidden", say);
    if (waiting.length > 0 && sourcesUsable && dep.status !== "changed") throw new RuleBroken("change-is-shown", say);
    const missing = dep.sources && sourcesUsable ? waiting.filter((source) => !dep.sources?.some((each) => each.line === source && each.drifts.length > 0)) : [];
    if (missing.length > 0) this.broken("every-change-is-listed", `${say}; not listed: ${missing.join(", ")}`);
    const told = (dep.sources ?? []).flatMap((source) => source.notes ?? []).map((note) => note.summary);
    const untold = handoffs.flatMap((source) => watch.notes.get(source) ?? []).filter((note) => !told.includes(note));
    if (untold.length > 0 && sourcesUsable) this.broken("every-note-stays-until-read", `${say}; missing ${untold.join(", ")}`);
    if (handoffs.length > 0 && sourcesUsable && dep.status !== "changed") this.broken("handoff-stays-until-read", `${say}; handoffs ${handoffs.join(", ")}`);
    if (!sourcesUsable && dep.status === "holds") this.broken("lost-source-never-holds", say);
    const mayAlert = outstanding.length > waiting.length || watch.handoffs.size > 0 || [...watch.touched].some((s) => usable(s) && s in watch.reviewed);
    if (waiting.length === 0 && dep.status === "changed" && !mayAlert) this.broken("no-false-alarm", `${say}; ${JSON.stringify(dep.baselineDrifts ?? dep.matchingEvents.map((e) => e.summary))}`);
    if (waiting.length === 0 && dep.status === "unverified" && sourcesUsable) this.broken("settles-when-sources-answer", say);
    for (const drift of dep.sources?.flatMap((each) => each.drifts) ?? dep.baselineDrifts ?? []) {
      const source = drift.sourceLine ? this.lines.get(drift.sourceLine) : undefined;
      if (drift.previous !== watch.accepted || !source || drift.next !== source.value) throw new RuleBroken("old-and-new-are-true", `${say}; shown ${String(drift.previous)} -> ${String(drift.next)} on ${drift.sourceLine}`);
    }
  }

  private checkDecision(id: string, view: CoordinationView): void {
    const state = this.decision?.watchers.get(id);
    if (!this.decision || !state) return;
    const dep = view.dependencies.find((d) => d.kind === "decision");
    if (!dep) return this.broken("watch-kept", `${id} lost its decision dependency`);
    if (!this.readable(id, this.decision.line)) {
      if (dep.status === "holds") this.broken("lost-source-never-holds", `${id} holds on a decision it can't read`);
      return;
    }
    const expected = state === "unseen" ? "changed" : "holds";
    if (dep.status !== expected) throw new RuleBroken("decision-stays-until-read", `${id} says ${dep.status}, expected ${expected}`);
  }
}

/** Small repeatable random numbers for the seeded walk. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Runs actions in order and checks every rule after each one. */
export async function runActions(actions: readonly WorldAction[]): Promise<CoordinationWorld> {
  const world = await CoordinationWorld.open();
  for (const [index, action] of actions.entries()) {
    try {
      await world.act(action);
      await world.check();
    } catch (err) {
      if (err instanceof RuleBroken) throw new RuleBroken(err.rule, `step ${index + 1} ${JSON.stringify(action)}: ${err.message}`);
      throw err;
    }
  }
  return world;
}
