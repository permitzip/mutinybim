/**
 * @jest-environment node
 *
 * #2273 on the script side: documents.bcfTopics and documents.exportModel
 * format "bcf". The preview refuses what the file would (an empty list, an
 * unknown question, a model with no questions), refuses a scope or a
 * questions list where it can't apply, and refuses a partial read that could
 * leave an answer, a reply or a saved view out of a topic unseen. Numbers are
 * sent as question ids, so renumbering after approval can't change the file.
 */
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { defineScript, documents, runScript, sliceModel, type ScriptContext } from "../src/index";

function runCmd(model: ModelState, cmd: Command): ModelState {
  const r = withUpgradePolicy(() => true, () => executeCommand(model, cmd, { actorId: "u-1", actor: { id: "u-1", name: "A. Asker", kind: "human" }, at: "2026-12-01T09:00:00.000Z" }));
  if (!r.ok) throw new Error(`${cmd.type}: ${r.error.message}`);
  return r.model;
}

function makeModel(withQuestion = true): ModelState {
  let m: ModelState = { modelId: "script-bcf", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = runCmd(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  if (withQuestion) m = runCmd(m, { type: "add_question", questions: [{ questionId: "q-1", number: "Q-1", text: "Is this level 1?", askOf: "Architect", anchor: { elementIds: ["lvl-1"] } }] } as Command);
  return m;
}

const ALL_KINDS = ["question", "question_answer", "question_reply", "view"];

async function run(body: (ctx: ScriptContext) => void, opts: { kinds?: string[]; model?: ModelState } = {}) {
  const script = defineScript({ kind: "layout", reads: opts.kinds ? { kinds: opts.kinds } : { all: true }, parameters: {}, run: body });
  const slice = sliceModel(opts.model ?? makeModel(), script.manifest.reads, [], []);
  const out = await runScript(script, { slice, values: {}, scriptHash: `bcf-${Math.random()}` });
  if (out.kind === "branch_action") throw new Error("Expected a layout output.");
  return out;
}

describe("#2273 documents.exportModel bcf", () => {
  it("queues one bcf export naming the questions by id, and bcfTopics reads the same plan", async () => {
    const out = await run((ctx) => {
      ctx.report("topics", documents.bcfTopics(ctx).map((t) => t.title));
      documents.exportModel(ctx, { format: "bcf", questions: ["Q-1"] });
    });
    expect(out.exports).toEqual([expect.objectContaining({ target: "bcf", scope: { kind: "model" }, questions: ["q-1"] })]);
    expect(out.report?.[0]?.value).toEqual(["Q-1 Is this level 1?"]);
    const all = await run((ctx) => { documents.exportModel(ctx, { format: "bcf" }); });
    expect(all.exports?.[0]).not.toHaveProperty("questions");
  });

  it("refuses an empty list, an unknown question, a model with none, a scope and questions on another format", async () => {
    await expect(run((ctx) => { documents.exportModel(ctx, { format: "bcf", questions: [] }); })).rejects.toThrow("Name at least one question");
    await expect(run((ctx) => { documents.exportModel(ctx, { format: "bcf", questions: ["Q-7"] }); })).rejects.toThrow('No question in this model is "Q-7"');
    await expect(run((ctx) => { documents.exportModel(ctx, { format: "bcf" }); }, { model: makeModel(false) })).rejects.toThrow("This model has no questions");
    await expect(run((ctx) => { documents.exportModel(ctx, { format: "bcf", scope: { level: "Level 1" } }); })).rejects.toThrow("leave scope out");
    await expect(run((ctx) => { documents.exportModel(ctx, { format: "ifc", questions: ["Q-1"] }); })).rejects.toThrow('questions is for format "bcf" only');
  });

  it("refuses a read that leaves replies or views out, naming the kinds to add", async () => {
    await expect(run((ctx) => { documents.bcfTopics(ctx); }, { kinds: ["question"] })).rejects.toThrow('"question_answer", "question_reply", "view"');
    await expect(run((ctx) => { documents.exportModel(ctx, { format: "bcf" }); }, { kinds: ["question", "question_answer", "question_reply"] })).rejects.toThrow('Add "view" to reads.kinds');
  });

  it("refuses to call an unread subject deleted: a read of the question kinds alone can't tell", async () => {
    await expect(run((ctx) => { documents.bcfTopics(ctx); }, { kinds: ALL_KINDS })).rejects.toThrow("can't tell whether these subject elements were deleted or only not read: lvl-1");
    // With everything read, a subject that really is gone is named as missing.
    const gone = run((ctx) => { ctx.report("missing", documents.bcfTopics(ctx)[0]!.missingElementIds); }, { model: (() => { const m = makeModel(); const { "lvl-1": _lvl, ...rest } = m.elements; return { ...m, elements: rest as ModelState["elements"] }; })() });
    await expect(gone.then((o) => o.report?.[0]?.value)).resolves.toEqual(["lvl-1"]);
  });
});
