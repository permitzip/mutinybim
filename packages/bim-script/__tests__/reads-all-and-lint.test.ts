/** @jest-environment node */
import { asRevision, DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { defineScript, kitUseWarnings, runScript, sliceModel } from "../src/index";
import { building } from "../src/kit-building";

describe("reads.all whole-model slice and namespace lint", () => {
  it("sets complete: true and allows whole-model reviews when reads.all is true", async () => {
    const model: ModelState = {
      modelId: "all-slice-test",
      revision: asRevision(1),
      settings: DEFAULT_SETTINGS,
      connections: [],
      elements: {
        L1: { id: "L1" as never, kind: "level", name: "Level 1", elevationMm: 0 } as never,
        "w-1": {
          id: "w-1" as never,
          kind: "wall",
          levelId: "L1" as never,
          start: { x: 0, y: 0 },
          end: { x: 4000, y: 0 },
          thicknessMm: 150,
          heightMm: 3000,
        } as never,
      },
    };
    const partial = sliceModel(model, { levels: true });
    expect(partial.complete).toBeUndefined();

    const full = sliceModel(model, { all: true });
    expect(full.complete).toBe(true);
    expect(full.elements["w-1"]).toBeDefined();

    const script = defineScript({
      kind: "layout",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        const res = building.compareWallAlternatives(ctx, {
          wallIds: ["w-1"],
          alternatives: [
            { label: "Extend", base: { modelId: "all-slice-test", revision: 1 }, command: { type: "move_line_end", elementId: "w-1", end: "end", to: { x: 4500, y: 0 } } },
            { label: "Shorten", base: { modelId: "all-slice-test", revision: 1 }, command: { type: "move_line_end", elementId: "w-1", end: "end", to: { x: 3500, y: 0 } } },
          ],
        });
        ctx.report("cmp", res);
      },
    });
    const out = await runScript(script, { slice: full, values: {}, scriptHash: "all-test" });
    expect(out.report?.[0]?.value).toMatchObject({ status: "comparable" });
  });

  it("lints unknown methods on plumbing, mechanical, and civil namespaces", () => {
    const src = `
import { defineScript, plumbing, mechanical, civil } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    plumbing.noSuchPlumbing(ctx);
    mechanical.noSuchMech(ctx);
    civil.noSuchCivil(ctx);
  },
});
`;
    const warnings = kitUseWarnings(src);
    expect(warnings.map((w) => w.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("plumbing.noSuchPlumbing"),
        expect.stringContaining("mechanical.noSuchMech"),
        expect.stringContaining("civil.noSuchCivil"),
      ]),
    );
  });
});
