import { DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import {
  ScriptBuildError,
  branches,
  checkScriptOutput,
  defineScript,
  kitDeclarations,
  parseScriptOutput,
  runScript,
  searchReference,
  sliceModel,
  type SliceBranchInfo,
} from "../src/index";

function baseModel(revision = 5): ModelState {
  return {
    modelId: "demo",
    revision: revision as ModelState["revision"],
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

const KNOWN_BRANCHES: readonly SliceBranchInfo[] = [
  { id: "br-opt-a", name: "Option A", state: "open", baseRevision: 3 },
  { id: "br-opt-b", name: "Option B", state: "open", baseRevision: 5 },
];

describe("bim-script branches kit (#672)", () => {
  it("reads current branch (null on Main, metadata on a branch) and lists known branches", async () => {
    const inspect = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        ctx.report("current", branches.current(ctx));
        ctx.report("list", branches.list(ctx));
      },
    });

    const onMain = await runScript(inspect, {
      slice: sliceModel(baseModel(), {}, [], [], {}, { branch: null, branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-read-main",
    });
    expect(onMain.kind).toBe("edits");
    expect(onMain.report).toEqual([
      { label: "current", value: null },
      { label: "list", value: KNOWN_BRANCHES },
    ]);

    const onBranch = await runScript(inspect, {
      slice: sliceModel(baseModel(), {}, [], [], {}, { branch: KNOWN_BRANCHES[0], branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-read-branch",
    });
    expect(onBranch.report).toEqual([
      { label: "current", value: KNOWN_BRANCHES[0] },
      { label: "list", value: KNOWN_BRANCHES },
    ]);
  });

  it("emits kind: branch_action for create, checkout, and proposeMerge and passes parse + check", async () => {
    const createScript = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.create(ctx, { name: "  Design Option C  ", fromRevision: 3 });
      },
    });
    const created = await runScript(createScript, {
      slice: sliceModel(baseModel(5), {}, [], [], {}, { branch: null, branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-create",
    });
    expect(created).toMatchObject({
      kind: "branch_action",
      label: 'Create branch "Design Option C" from Rev 3',
      branchAction: { action: "create", name: "Design Option C", fromRevision: 3 },
    });
    expect(parseScriptOutput(created)).toEqual(created);
    expect(checkScriptOutput(baseModel(5), created)).toMatchObject({
      kind: "branch_action",
      ok: true,
      problems: [],
    });
    // fromRevision newer than current revision fails checkScriptOutput
    expect(checkScriptOutput(baseModel(2), created)).toMatchObject({
      kind: "branch_action",
      ok: false,
      problems: [expect.stringContaining("fromRevision (3) is newer")],
    });

    const checkoutScript = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.checkout(ctx, { target: "Option A" });
      },
    });
    const checkedOut = await runScript(checkoutScript, {
      slice: sliceModel(baseModel(5), {}, [], [], {}, { branch: null, branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-checkout",
    });
    expect(checkedOut).toMatchObject({
      kind: "branch_action",
      label: 'Switch to branch "Option A"',
      branchAction: { action: "checkout", target: "Option A" },
    });
    expect(parseScriptOutput(checkedOut)).toEqual(checkedOut);

    const mergeScript = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.proposeMerge(ctx, { summary: "Coordinate Level 2 layout" });
      },
    });
    const proposed = await runScript(mergeScript, {
      slice: sliceModel(baseModel(5), {}, [], [], {}, { branch: KNOWN_BRANCHES[0], branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-propose",
    });
    expect(proposed).toMatchObject({
      kind: "branch_action",
      label: "Propose merge: Coordinate Level 2 layout",
      branchAction: { action: "propose_merge", summary: "Coordinate Level 2 layout" },
    });
    expect(parseScriptOutput(proposed)).toEqual(proposed);

    const rebaseScript = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.rebaseFromMain(ctx, { summary: "Pull latest Main walls" });
      },
    });
    const rebased = await runScript(rebaseScript, {
      slice: sliceModel(baseModel(5), {}, [], [], {}, { branch: KNOWN_BRANCHES[0], branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-rebase",
    });
    expect(rebased).toMatchObject({
      kind: "branch_action",
      label: "Rebase from Main: Pull latest Main walls",
      branchAction: { action: "rebase_from_main", summary: "Pull latest Main walls" },
    });
    expect(parseScriptOutput(rebased)).toEqual(rebased);
    expect(checkScriptOutput(baseModel(5), rebased)).toMatchObject({
      kind: "branch_action",
      ok: true,
      problems: [],
    });

    const rebaseNoSummary = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.rebaseFromMain(ctx);
      },
    });
    const rebasedDefault = await runScript(rebaseNoSummary, {
      slice: sliceModel(baseModel(5), {}, [], [], {}, { branch: KNOWN_BRANCHES[0], branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-rebase-default",
    });
    expect(rebasedDefault).toMatchObject({
      kind: "branch_action",
      label: "Rebase current branch from Main",
      branchAction: { action: "rebase_from_main" },
    });
  });

  it("validates branch name, checkout target, fromRevision, and summary with ScriptBuildError", async () => {
    const slice = sliceModel(baseModel(5), {}, [], [], {}, { branch: null, branches: KNOWN_BRANCHES });
    const runBad = async (fn: (ctx: Parameters<Parameters<typeof defineScript>[0]["run"]>[0]) => void) => {
      const s = defineScript({ kind: "layout", reads: {}, parameters: {}, run: fn });
      await expect(runScript(s, { slice, values: {}, scriptHash: "sha256:bad" })).rejects.toBeInstanceOf(ScriptBuildError);
    };

    await runBad((ctx) => branches.create(ctx, { name: "   " }));
    await runBad((ctx) => branches.create(ctx, { name: "a".repeat(81) }));
    await runBad((ctx) => branches.create(ctx, { name: "bad\nname" }));
    await runBad((ctx) => branches.create(ctx, { name: "ok", fromRevision: -1 }));
    await runBad((ctx) => branches.create(ctx, { name: "ok", fromRevision: 1.5 }));
    await runBad((ctx) => branches.checkout(ctx, { target: "" }));
    await runBad((ctx) => branches.checkout(ctx, { target: "bad\tbranch" }));
    await runBad((ctx) => branches.proposeMerge(ctx, { summary: "   " }));
    await runBad((ctx) => branches.rebaseFromMain(ctx, { summary: "   " }));
    await runBad((ctx) => branches.rebaseFromMain(ctx, { summary: "bad\nline" }));
  });

  it("enforces mutual exclusion between branch actions and model edits, and allows at most one branch action per script", async () => {
    const slice = sliceModel(baseModel(5), {}, [], [], {}, { branch: null, branches: KNOWN_BRANCHES });

    const branchThenEdit = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.create(ctx, { name: "Option C" });
        ctx.edit({ type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 4000 });
      },
    });
    await expect(runScript(branchThenEdit, { slice, values: {}, scriptHash: "sha256:mix1" })).rejects.toThrow(
      "Create, switch, or merge a branch in its own script first, then run your edit script on that branch.",
    );

    const editThenBranch = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        ctx.edit({ type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 4000 });
        branches.checkout(ctx, { target: "main" });
      },
    });
    await expect(runScript(editThenBranch, { slice, values: {}, scriptHash: "sha256:mix2" })).rejects.toThrow(
      "Create, switch, or merge a branch in its own script first, then run your edit script on that branch.",
    );

    const twoBranchActions = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.create(ctx, { name: "Option C" });
        branches.checkout(ctx, { target: "main" });
      },
    });
    await expect(runScript(twoBranchActions, { slice, values: {}, scriptHash: "sha256:two" })).rejects.toThrow(
      "at most one branch action per run",
    );
  });

  it("surfaces branches kit functions and recipe in reference search and kitDeclarations", () => {
    const hits = searchReference("branch", 20).map((h) => h.name);
    expect(hits).toEqual(
      expect.arrayContaining([
        "branches.current",
        "branches.list",
        "branches.create",
        "branches.checkout",
        "branches.proposeMerge",
        "branches.rebaseFromMain",
        "Hosted model branching",
      ]),
    );
    const dts = kitDeclarations();
    expect(dts).toContain("export const branches:");
    expect(dts).toContain("SliceBranchInfo");
    expect(dts).toContain("BranchCreateSpec");
    expect(dts).toContain("BranchRebaseFromMainSpec");
  });
});
