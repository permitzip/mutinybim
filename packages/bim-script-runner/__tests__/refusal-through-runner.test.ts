/**
 * @jest-environment node
 *
 * A refused step's code and element ids cross the runner (upstream #247):
 * the script's process says them beside the sentence, the supervisor passes
 * them on, and the host's result schema keeps them. Before, the child's line
 * was `{ ok: false, message }` and nothing else, so the run result could only
 * carry prose.
 *
 * Nothing that reads today's result breaks: the code is still `script_error`,
 * the message is the same sentence, a result with no refusal parses as it
 * did, and a refusal that isn't in the kit's shape is dropped, not a reason
 * to refuse the whole result.
 */
import { resolve } from "node:path";
import { z } from "zod";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, type ModelState } from "@permitzip/bim-kernel";
import { KIT_ENTRIES, KIT_RECIPES, RUNNER_CONTRACT, runFailureWords, sliceModel, type ScriptRunResult } from "@permitzip/bim-script";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { stoppedLine } from "../src/child";
import { REFUSED_STEP_CODE } from "../src/protocol";
import { RUNNER_RESULT_SCHEMA, toScriptRunResult } from "../src/result";

const REPO_ROOT = resolve(__dirname, "../../..");

function oneLevel(): ModelState {
  const empty: ModelState = { modelId: "runner-refusal", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const made = executeCommand(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  if (!made.ok) throw new Error(made.error.message);
  return made.model;
}

const script = (body: string) =>
  ['import { defineScript } from "@permitzip/bim-script";', "export default defineScript({", '  kind: "layout",', "  reads: { levels: true },", "  parameters: {},", "  run(ctx) {", body, "  },", "});", ""].join("\n");

/** The result schema as it was before this change: what a host that hasn't updated reads a result with. */
const OLD_RESULT_SCHEMA = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), output: z.unknown(), manifest: z.unknown().optional(), bytes: z.number().int().min(0), ms: z.number().min(0) }),
  z.object({ ok: z.literal(false), code: z.enum(["cap_memory", "cap_time", "cap_output", "script_error", "runner_error"]), message: z.string().max(4000), ms: z.number().min(0) }),
]);

describe("refusal-through-runner", () => {
  beforeAll(() => installFirstPartyAddOns());
  const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, limits: { memoryMb: 512, wallMs: 20_000, outputBytes: 2 * 1024 * 1024 } });
  const run = (source: string): Promise<ScriptRunResult> => runner.run({ source, scriptHash: "sha256:runner-refusal", values: {}, slice: sliceModel(oneLevel(), { levels: true }) });

  it("a step the kernel refuses: the same code and sentence, with the refusal beside them", async () => {
    const result = await run(script('    ctx.edit({ type: "create_level", levelId: "L1", name: "Again", elevationMm: 3000 });'));
    expect(result).toMatchObject({ ok: false, code: "script_error", message: "Line 7: Step 1 (create_level) was refused: L1 already exists; choose a new id" });
    expect(!result.ok && result.refusal).toEqual({ source: "kernel", code: "already_exists", elementIds: ["L1"], step: 1, command: "create_level" });
    // The words a person reads are the ones they read before: no code in the prose.
    expect(!result.ok && runFailureWords(result, RUNNER_CONTRACT)).toBe("The script stopped: Line 7: Step 1 (create_level) was refused: L1 already exists; choose a new id");
  }, 120_000);

  it("a read beyond the script's reads says so as data, not as a fault of the model", async () => {
    const result = await run(script('    ctx.model.get("wall-7");'));
    expect(result).toMatchObject({ ok: false, code: "script_error" });
    expect(!result.ok && result.refusal).toEqual({ source: "reads", elementIds: ["wall-7"] });
  }, 120_000);

  it("a typo in the script is still script_error, with no refusal", async () => {
    const result = await run(script("    ctx.modle.levels();"));
    expect(result).toMatchObject({ ok: false, code: "script_error" });
    expect(!result.ok && result.message).toContain("Line 7: ");
    expect(result).not.toHaveProperty("refusal");
  }, 120_000);

  it("the reference's worked example runs: the script catches the refusal, branches on its code and goes on", async () => {
    const example = KIT_ENTRIES.find((e) => e.name === "scriptRefusalOf")?.example ?? "";
    expect(example).toContain('scriptRefusalOf(err)?.code !== "already_exists"');
    expect(KIT_RECIPES.find((r) => r.name === "A refused step")?.example).toBe(example);
    // On a model whose "roof" id is taken (here by a level of another name), the first step is refused and the second lands.
    const taken = executeCommand(oneLevel(), { type: "create_level", levelId: "roof", name: "Penthouse", elevationMm: 6000 });
    if (!taken.ok) throw new Error(taken.error.message);
    const result = await runner.run({ source: example, scriptHash: "sha256:runner-refusal", values: {}, slice: sliceModel(taken.model, { levels: true }) });
    expect(result).toMatchObject({ ok: true, output: { kind: "edits", steps: 1 } });
    const made = result.ok ? (result.output as { batches: { commands: { levelId: string }[] }[] }).batches[0]?.commands[0]?.levelId : "";
    expect(made).toMatch(/^level-/);
  }, 120_000);

  it("the child's line: words as before, the refusal only when the error is one", () => {
    expect(stoppedLine(new Error("the part has no connector"))).toEqual({ ok: false, message: "the part has no connector" });
    const refused = Object.assign(new Error("Step 2 (move_elements) was refused: W-1 is locked"), { refusal: { source: "kernel", code: "locked", elementIds: ["W-1"], step: 2, command: "move_elements" } });
    expect(stoppedLine(refused)).toEqual({ ok: false, message: "Step 2 (move_elements) was refused: W-1 is locked", refusal: { source: "kernel", code: "locked", elementIds: ["W-1"], step: 2, command: "move_elements" } });
    // A script can throw anything: a `refusal` that isn't one is not passed on.
    expect(stoppedLine(Object.assign(new Error("mine"), { refusal: { code: 7 } }))).toEqual({ ok: false, message: "mine" });
  });

  it("the result schema keeps a refusal, drops one that isn't in the kit's shape, and reads an old line as before", () => {
    const base = { ok: false as const, code: "script_error" as const, message: "Step 1 (create_level) was refused: L1 already exists; choose a new id", ms: 3 };
    const refusal = { source: "kernel", code: "already_exists", elementIds: ["L1"], step: 1, command: "create_level" };
    const kept = RUNNER_RESULT_SCHEMA.parse({ ...base, refusal });
    expect(toScriptRunResult(kept, () => 3)).toEqual({ ...base, refusal });
    const dropped = RUNNER_RESULT_SCHEMA.safeParse({ ...base, refusal: { source: "the weather", elementIds: "all of them" } });
    expect(dropped.success && toScriptRunResult(dropped.data, () => 3)).toEqual(base);
    const old = RUNNER_RESULT_SCHEMA.parse(base);
    expect(toScriptRunResult(old, () => 3)).toEqual(base);
    expect(toScriptRunResult(old, () => 3)).not.toHaveProperty("refusal");
  });

  it("a host that hasn't updated still reads the new line: the fields it knows are unchanged", () => {
    const line = { ok: false, code: REFUSED_STEP_CODE, message: "Step 1 (create_level) was refused: L1 already exists; choose a new id", ms: 3, refusal: { source: "kernel", code: "already_exists", elementIds: ["L1"], step: 1, command: "create_level" } };
    expect(OLD_RESULT_SCHEMA.parse(line)).toEqual({ ok: false, code: "script_error", message: line.message, ms: 3 });
  });
});
