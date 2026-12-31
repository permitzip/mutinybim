// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * The issues of a steel frame's fabrication files, kept in the model: given out by script, saved, reopened, given out
 * again, and refused once the steel is another. The drawings themselves are tested in the Structural add-on.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, elementsFromRows, KINDS_ADDON_OWNED_FEATURE, type BimElement, type Command, type ModelState } from "@permitzip/bim-kernel";
import { FRAME_FABRICATION_EXPORT_TARGET } from "../../bim-pack-structural/src/fabrication";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import example from "../examples/steel-frame-fabrication";
import { building, defineScript, runScript, sliceModel, structural, units, type ScriptExportRequest, type SteelFrameIssue } from "../src";

const FEATURES = [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, KINDS_ADDON_OWNED_FEATURE], KIND = "struct.fabrication_issue";
type Ran = { readonly batches: readonly Command[]; readonly exports: readonly ScriptExportRequest[]; readonly reports: string } | { readonly refused: string };
async function play(log: Log, script: Parameters<typeof runScript>[0], values: Readonly<Record<string, string>> = {}): Promise<Ran> {
  try {
    const out = await runScript(script, { slice: sliceModel(log.head, script.manifest.reads, [], FEATURES), values, scriptHash: "issues" });
    return { batches: out.kind === "edits" ? out.batches as readonly Command[] : [], exports: "exports" in out ? out.exports ?? [] : [], reports: JSON.stringify(out) };
  } catch (e) { return { refused: e instanceof Error ? e.message : String(e) }; }
}
const issue = (revision: string, date: string, note: string) => ({ revision, date, note });
const ran = (r: Ran) => { if ("refused" in r) throw new Error(r.refused); return r; }, refusal = (r: Ran) => ("refused" in r ? r.refused : "ran");
const apply = (log: Log, r: Ran) => { for (const c of ran(r).batches) log.ok(JSON.parse(JSON.stringify(c)) as never); };
/** The ZIP an export gives on the model as it is saved. */
const write = (log: Log, r: Ran): Uint8Array => { const [e] = ran(r).exports; if (!e) throw new Error("no export"); return FRAME_FABRICATION_EXPORT_TARGET.write({ model: log.head, scope: e.scope, options: e.options, fileName: e.fileName, timeStamp: "2027-02-01T00:00:00Z" } as never).bytes as Uint8Array; };
const reopened = (head: ModelState): Log => new Log({ ...head, elements: elementsFromRows(JSON.parse(JSON.stringify(Object.values(head.elements))) as BimElement[]) });
const kept = (log: Log) => Object.values(log.head.elements).filter((e) => String(e.kind) === KIND);
const beamAt = (log: Log, mark: string) => Object.values(log.head.elements).find((e) => e.kind === "beam" && e.values?.mark === mark)?.id ?? "";

/** The frame saved, and issue A given out and saved. Every test goes on from a copy. */
let steel: ModelState, afterA: ModelState, first: Ran, zipA: Uint8Array;
beforeAll(async () => {
  installFirstPartyAddOns();
  const log = new Log({ modelId: "issues", revision: 0 as never, elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  apply(log, await play(log, example)); steel = log.head;
  first = await play(log, example, issue("A", "2026-12-30", "First issue"));
  apply(log, first); afterA = log.head; zipA = write(log, first);
}, 120_000);

describe("issues of steel frame files kept in the model", () => {
  it("saves one issue with the files, small enough to ask for without its history", () => {
    expect(kept(new Log(steel))).toHaveLength(0);
    expect(ran(first).batches).toHaveLength(1);
    expect(kept(new Log(afterA))).toEqual([expect.objectContaining({ job: "Frame example", previousId: null, record: expect.objectContaining({ status: "NOT FOR FABRICATION", revisions: [expect.objectContaining({ revision: "A", modelRevision: steel.revision })] }) })]);
    expect(JSON.stringify(ran(first).exports[0]?.options)).not.toContain("sha384");
  });

  it("writes the same ZIP again after the model is saved, reopened and edited elsewhere", async () => {
    const log = reopened(afterA);
    apply(log, await play(log, defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) { building.level(ctx, { name: "Roof of another building", elevation: units.ft(40) }); } })));
    const r = await play(log, example, issue("A", "2026-12-30", "First issue"));
    expect(ran(r).batches).toHaveLength(0);
    expect(Buffer.from(write(log, r)).equals(Buffer.from(zipA))).toBe(true);
  });

  it("goes on from the stored issue, keeps both and changes only what the edit touched", async () => {
    const log = reopened(afterA), f0 = beamAt(log, "FX-F0");
    log.ok({ type: "set_element_values", elementIds: [f0], values: { "struct.section": "W14X22" } } as never);
    const r = await play(log, example, issue("B", "2027-01-05", "F0 is now W14X22"));
    expect(ran(r).reports).toContain("section W12X26 to W14X22");
    apply(log, r); write(log, r);
    let history: readonly SteelFrameIssue[] = [];
    ran(await play(log, defineScript({ kind: "layout", reads: { kinds: [KIND] }, parameters: {}, run(ctx) { history = structural.steelFrameIssues(ctx, "Frame example"); ctx.report("n", history.length); } })));
    expect(history.map((i) => [i.revision, i.note, i.modelRevision])).toEqual([["A", "First issue", steel.revision], ["B", "F0 is now W14X22", Number(afterA.revision) + 1]]);
    const [a, b] = history, revs = (i?: SteelFrameIssue) => new Map(i?.drawings.map((d) => [d.number, d.revision]));
    expect([...revs(a).values()].every((v) => v === "A")).toBe(true);
    expect([...revs(b)].filter(([, v]) => v === "B").map(([n]) => n)).toEqual(expect.arrayContaining(["b2", "E-1"]));
    expect(revs(b).get("b1")).toBe("A");
    expect(b?.members.find((m) => m.id === f0)?.mark).toBe(a?.members.find((m) => m.id === f0)?.mark);
  });

  it("refuses to write a revision again once the steel is another, in the script and in the export", async () => {
    const log = reopened(afterA);
    log.ok({ type: "set_element_values", elementIds: [beamAt(log, "FX-F0")], values: { "struct.section": "W14X22" } } as never);
    expect(refusal(await play(log, example, issue("A", "2026-12-30", "First issue")))).toMatch(/revision A was already given out .*steel or the job is not as it was/);
    expect(() => write(log, first)).toThrow(/Files under one revision never change.*Nothing was written/);
  });

  it("gives a member made again under an old ID no mark or history of the one before", async () => {
    const log = reopened(steel), f0 = beamAt(log, "FX-F0"), was = log.head.elements[f0];
    log.ok({ type: "set_element_values", elementIds: [f0], values: { "struct.grade": "A572 Gr 50" } } as never);
    log.ok({ type: "set_element_values", elementIds: [f0], values: { "struct.grade": "A992" } } as never);
    log.ok({ type: "set_element_values", elementIds: [f0], values: { "struct.section": "W14X22" } } as never);
    apply(log, await play(log, example, issue("A", "2026-12-30", "First issue")));
    log.ok({ type: "delete_elements", ids: [f0], policy: "cascade" } as never);
    if (was?.kind !== "beam") throw new Error("not a beam");
    log.ok({ type: "create_element", elementId: f0, levelId: Object.values(log.head.elements).find((e) => e.kind === "level")?.id, kind: "beam", classId: "struct.beam_steel", material: "steel", placement: { kind: "line", start: was.start, end: was.end }, baseOffsetMm: 12 * 304.8, values: was.values } as never);
    const r = await play(log, example, issue("B", "2027-01-05", "F0 made again"));
    expect(ran(r).reports).toContain("its ID was used again since the last issue");
    expect(ran(r).reports).toContain(JSON.stringify({ id: f0, change: "new", what: [] }));
  });

  it.each<[string, (head: ModelState) => ModelState, Readonly<Record<string, string>>, RegExp]>([
    ["a date before the last issue", (head) => head, issue("B", "2026-12-01", "x"), /before revision A/],
    ["a damaged issue", (head) => ({ ...head, elements: Object.fromEntries(Object.entries(head.elements).map(([id, e]) => [id, String(e.kind) === KIND ? { ...e, record: { status: "x" } } as never : e])) }), issue("B", "2027-01-05", "x"), /damaged/],
  ])("refuses %s", async (_name, change, values, why) => {
    const log = new Log(change(afterA));
    expect(refusal(await play(log, example, values))).toMatch(why);
  });

  it("refuses the next issue when an earlier one was taken out", async () => {
    const log = reopened(afterA);
    apply(log, await play(log, example, issue("B", "2027-01-05", "Nothing changed")));
    const [a] = kept(log).filter((k) => String(k.id).endsWith("--A"));
    log.ok({ type: "delete_elements", ids: [a?.id], policy: "refuse" } as never);
    expect(refusal(await play(log, example, issue("C", "2027-01-06", "x")))).toMatch(/earlier issue .* is missing/);
  });

  it("saves a revision once, whoever sends it", () => {
    const log = reopened(afterA), [again] = ran(first).batches;
    const r = log.submit(JSON.parse(JSON.stringify(again)) as never);
    expect(r.ok ? "saved" : r.message).toMatch(/already given out/);
  });

  it("asks for the steel to be saved first", async () => {
    const log = reopened(steel), f0 = beamAt(log, "FX-F0");
    const script = defineScript({
      kind: "layout", reads: { levels: true, kinds: ["beam", "column", "grid", "element_type", KIND] }, parameters: {},
      run(ctx) {
        ctx.edit({ type: "set_element_values", elementIds: [f0], values: { "struct.section": "W14X22" } } as never);
        structural.checkSteelFrameFabrication(ctx, { members: [f0], issue: issue("A", "2026-12-30", "First issue"), keepAs: "Frame example" });
      },
    });
    expect(refusal(await play(log, script))).toMatch(/Apply those changes first/);
  });
});
