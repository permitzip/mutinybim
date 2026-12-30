/**
 * SPDX-License-Identifier: Apache-2.0
 * @jest-environment node
 */
/*
 * Several dependencies that share branches and values, checked after every
 * step against rules that know only what people did (#2793).
 */
import { asElementId, type DependencyViewItem } from "@permitzip/bim-kernel";
import { DECK, ROOF, Stage } from "./support/coordination-stage";
import { seeded } from "./support/coordination-world";

const PIT = "lvl-pit";
const LEVELS = [ROOF, DECK, PIT];
const START: Readonly<Record<string, number>> = { [ROOF]: 3000, [DECK]: 1000, [PIT]: -500 };
const SOURCES = ["main", "Mechanical", "Electrical"];

interface Known {
  ids: string[];
  /** What it says it assumes. Every deliberate save says something new, so an older review is always out of date. */
  words: string;
  accepted: Record<string, { value: number; from: string }>;
  /** `branch:level` -> the value there that was last reviewed. */
  readonly reviewed: Map<string, number>;
  /** Differences a review of another branch created. Showing them is allowed, not required. */
  readonly allowed: Set<string>;
  seen?: { readonly dep: DependencyViewItem; readonly words: string; readonly values: Record<string, Record<string, number>> };
}

const fresh = (): Known => ({ ids: [], words: "", accepted: {}, reviewed: new Map(), allowed: new Set() });

class Several {
  private readonly now: Record<string, Record<string, number>> = Object.fromEntries(SOURCES.map((line) => [line, { ...START }]));
  private readonly deps = new Map<string, Known>();
  private saves = 0;
  private constructor(private readonly stage: Stage) {}

  static async open(): Promise<Several> {
    const stage = await Stage.open();
    await stage.edit("main", { type: "create_level", levelId: asElementId(PIT), name: "Pit", elevationMm: -500 });
    for (const name of ["Mechanical", "Electrical", "Structural"]) await stage.branch(name);
    const several = new Several(stage);
    await several.watch("a", [ROOF, DECK]);
    await several.watch("b", [DECK, PIT]);
    await several.watch("c", [ROOF]);
    return several;
  }

  async watch(id: string, ids: string[]): Promise<void> {
    const words = `Framing fits these levels (${(this.saves += 1)})`;
    await this.stage.save("Structural", { id, kind: "element", elementIds: ids, fields: ["elevationMm"], assumption: words });
    const known = this.deps.get(id) ?? fresh();
    for (const level of LEVELS) {
      if (ids.includes(level) && !known.ids.includes(level)) known.accepted[level] = { value: START[level] ?? 0, from: "Structural" };
      if (!ids.includes(level)) for (const line of SOURCES) for (const set of [known.reviewed, known.allowed]) set.delete(`${line}:${level}`);
    }
    known.ids = ids;
    known.words = words;
    this.deps.set(id, known);
  }

  async edit(line: string, level: string, elevationMm: number): Promise<void> {
    if (this.now[line]?.[level] === elevationMm) return;
    await this.stage.edit(line, { type: "update_level", levelId: asElementId(level), elevationMm });
    (this.now[line] ??= {})[level] = elevationMm;
    for (const known of this.deps.values()) known.allowed.delete(`${line}:${level}`);
  }

  private differs(known: Known, line: string): string[] {
    return known.ids.filter((level) => {
      const value = this.now[line]?.[level];
      return value !== known.accepted[level]?.value && (value !== START[level] || known.accepted[level]?.from === line);
    });
  }

  private waiting(known: Known, line: string): string[] {
    return this.differs(known, line).filter((level) => this.now[line]?.[level] !== known.reviewed.get(`${line}:${level}`));
  }

  async look(id: string): Promise<void> {
    const known = this.known(id);
    known.seen = { dep: await this.stage.dep("Structural", id), words: known.words, values: structuredClone(this.now) };
  }

  private known(id: string): Known {
    const known = this.deps.get(id);
    if (!known) throw new Error(`no dependency ${id}`);
    return known;
  }

  async review(id: string, line: string, how: "adopt" | "keep"): Promise<void> {
    const known = this.known(id);
    const source = known.seen?.dep.sources?.find((each) => each.line === this.stage.id(line));
    if (!known.seen || !source) return;
    const { dep, words, values } = known.seen;
    const item = this.stage.reviewItem(dep, how, line);
    const reply = await this.stage.ask("Structural", { type: "coordination_dependency_set", items: [item] });
    const current = words === known.words && known.ids.every((level) => values[line]?.[level] === this.now[line]?.[level]);
    expect({ id, line, how, saved: reply.type === "coordination_state" }).toEqual({ id, line, how, saved: current });
    if (!current) return;
    const before = new Map(SOURCES.map((each) => [each, this.waiting(known, each)]));
    // Only what was waiting is taken: a value kept earlier stays kept, however often the same review is sent.
    if (how === "adopt") for (const level of this.waiting(known, line)) known.accepted[level] = { value: this.now[line]?.[level] ?? 0, from: line };
    for (const level of known.ids) known.reviewed.set(`${line}:${level}`, this.now[line]?.[level] ?? 0);
    for (const other of SOURCES) {
      for (const level of this.waiting(known, other)) {
        if (other === line || before.get(other)?.includes(level)) continue;
        if (before.get(other)?.length === 0) known.reviewed.set(`${other}:${level}`, this.now[other]?.[level] ?? 0);
        else known.allowed.add(`${other}:${level}`);
      }
    }
  }

  async check(): Promise<void> {
    const { dependencies } = await this.stage.view("Structural");
    for (const [id, known] of this.deps) {
      const dep = dependencies.find((each) => each.id === id);
      const shown = (dep?.sources ?? []).flatMap((source) => source.drifts.map((drift) => `${source.lineName}:${drift.elementId} ${String(drift.previous)} -> ${String(drift.next)}`)).sort();
      const expected = SOURCES.flatMap((line) => this.waiting(known, line).map((level) => ({ key: `${line}:${level}`, text: `${line === "main" ? "Main" : line}:${level} ${known.accepted[level]?.value} -> ${this.now[line]?.[level]}` })));
      const must = expected.filter(({ key }) => !known.allowed.has(key)).map(({ text }) => text);
      expect({ id, shown: shown.filter((text) => must.includes(text) || !expected.some((each) => each.text === text)) }).toEqual({ id, shown: must.sort() });
      const accepted = Object.fromEntries(known.ids.map((level) => [level, { elevationMm: known.accepted[level]?.value }]));
      expect({ id, words: dep?.assumption }).toEqual({ id, words: known.words });
      expect({ id, accepted: dep?.baseline }).toEqual({ id, accepted });
      expect({ id, status: dep?.status }).toEqual({ id, status: shown.length > 0 ? "changed" : "holds" });
    }
  }
}

test.each([11, 12, 14, 115, 116, 159])("random edits, changed scopes and late reviews keep every dependency right (seed %i)", async (seed) => {
  const random = seeded(seed);
  const pick = <T>(from: readonly T[]): T => {
    const got = from[Math.floor(random() * from.length)];
    if (got === undefined) throw new Error("nothing to pick from");
    return got;
  };
  const several = await Several.open();
  const steps: string[] = [];
  for (let step = 0; step < 40; step += 1) {
    const roll = random();
    const id = pick(["a", "b", "c"]);
    const line = pick(SOURCES);
    try {
      if (roll < 0.4) {
        const level = pick(LEVELS);
        const value = (START[level] ?? 0) + pick([0, 300, 600]);
        steps.push(`edit ${line} ${level} ${value}`);
        await several.edit(line, level, value);
      } else if (roll < 0.55) {
        steps.push(`look ${id}`);
        await several.look(id);
      } else if (roll < 0.95) {
        const how = pick(["adopt", "keep"] as const);
        const again = random() < 0.6;
        // Sent twice, as a retry is, or answered the other way from the same reading.
        const then = pick(["once", "once", how, how === "adopt" ? "keep" : "adopt"] as const);
        steps.push(`${again ? "look and " : ""}${how} ${id} from ${line}${then === "once" ? "" : `, then ${then} again`}`);
        if (again) await several.look(id);
        await several.review(id, line, how);
        if (then !== "once") await several.review(id, line, then);
      } else {
        const ids = pick([[ROOF, DECK], [DECK, PIT], [ROOF], LEVELS]);
        steps.push(`watch ${id} ${ids.join()}`);
        await several.watch(id, [...ids]);
      }
      await several.check();
    } catch (err: unknown) {
      throw new Error(`${steps.join("\n")}\n${err instanceof Error ? err.message : String(err)}`);
    }
  }
}, 60_000);
