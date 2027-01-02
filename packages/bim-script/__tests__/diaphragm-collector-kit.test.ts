// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * End-to-end script-kit tests for `structural.diaphragmCollectorCheck` and
 * `structural.diaphragmCollectorBlock` (#76 / #2318), including strict upfront
 * option rejection and live sheet block placement + evaluation.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { defineScript, documents, runScript, sliceModel, structural, units, type ScriptContext } from "../src";

installFirstPartyAddOns();

const SRC = "Synthetic test diaphragm basis";

const commit = (m: ModelState, cmds: readonly Command[]): ModelState =>
  withUpgradePolicy(() => true, () =>
    cmds.reduce((cur, c) => {
      const r = executeCommand(cur, c);
      if (!r.ok) throw new Error(`${c.type}: ${r.error.message}`);
      return { ...r.model, revision: (cur.revision + 1) as Revision };
    }, m),
  );

describe("structural.diaphragmCollectorCheck & structural.diaphragmCollectorBlock", () => {
  it("runs diaphragmCollectorCheck and places a live diaphragmCollectorBlock on a sheet end-to-end", async () => {
    const model: ModelState = { modelId: "collector-kit-test", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const script = defineScript({
      kind: "layout",
      reads: { levels: true, kinds: ["sheet"] },
      parameters: {},
      run(ctx) {
        const spec = {
          line_length_ft: 80,
          diaphragm_reaction_kip: { value: 140, source: SRC },
          segments: [
            { id: "SW-1", start_ft: 10, end_ft: 25 },
            { id: "SW-2", start_ft: 45, end_ft: 65 },
          ],
          omega0: { value: 2.5, source: "ASCE 7-22 Table 12.2-1 (test)" },
          load_case: "seismic" as const,
          sdc: "C" as const, fpx_collector_kip: { value: 60, source: SRC }, load_basis: "LRFD" as const,
          collector_capacity_kip: { value: 75, source: SRC },
          chord_span_ft: 100,
          diaphragm_depth_ft: 80,
          chord_capacity_kip: { value: 50, source: SRC },
        };
        const res = structural.diaphragmCollectorCheck(ctx, spec);
        if (!res.ok) throw new Error(res.reason);
        const val = (k: string) => res.run.values.find((v) => v.key === k)?.value;
        ctx.report("collector", {
          v_d: val("v_d_klf"),
          v_w: val("v_w_klf"),
          peak: val("peak_collector_force_kip"),
          omega0: val("peak_collector_omega0_kip"),
          dc: val("collector_utilization"),
          eq: val("equilibrium_residual_kip"),
          chord: val("chord_force_kip"),
        });

        const block = structural.diaphragmCollectorBlock({ ...spec, mark: "Grid Line A" });
        const sheet = documents.sheet(ctx, { number: "S-704", name: "DIAPHRAGM COLLECTOR CHECK" });
        documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(20), y: units.mm(20) }, {
          title: "ASCE 7-22 DIAPHRAGM COLLECTOR (GRID LINE A)",
          options: block.options,
        });
      },
    });

    const out = await runScript(script, {
      slice: { ...sliceModel(model, script.manifest.reads), features: Object.values(PROTOCOL_FEATURES) },
      values: {},
      scriptHash: "sha256:collector-kit-test",
    });
    if (out.kind !== "edits") throw new Error(`Expected edits output, got ${out.kind}`);
    const report = out.report?.find((r) => r.label === "collector")?.value as Record<string, unknown>;
    expect(report).toEqual({
      v_d: 1.75,
      v_w: 4,
      peak: 26.25,
      omega0: 65.625,
      dc: 0.875,
      eq: 0,
      chord: 43.75,
    });
    const applied = commit(model, out.batches);
    expect(Object.values(applied.elements).some((e) => e.kind === "sheet")).toBe(true);
    expect(Object.values(applied.elements).some((e) => e.kind === "drawing_item")).toBe(true);
  });

  it("rejects unknown top-level, segment, and sourced options up front before calling ctx.calc", () => {
    const calc = jest.fn();
    const fakeCtx = { calc } as unknown as ScriptContext;
    const valid = {
      line_length_ft: 60,
      diaphragm_reaction_kip: { value: 60, source: SRC },
      segments: [{ id: "SW-1", start_ft: 20, end_ft: 40 }],
    };

    expect(() => structural.diaphragmCollectorCheck(fakeCtx, { ...valid, bogusOption: 1 } as never)).toThrow(/bogusOption/);
    expect(() =>
      structural.diaphragmCollectorCheck(fakeCtx, {
        ...valid,
        segments: [{ id: "SW-1", start_ft: 20, end_ft: 40, extraSegField: true }],
      } as never),
    ).toThrow(/extraSegField/);
    expect(() =>
      structural.diaphragmCollectorCheck(fakeCtx, {
        ...valid,
        diaphragm_reaction_kip: { value: 60, source: SRC, extraSrcField: 1 },
      } as never),
    ).toThrow(/extraSrcField/);
    expect(calc).not.toHaveBeenCalled();

    expect(() => structural.diaphragmCollectorBlock({ ...valid, unknownKey: 1 } as never)).toThrow(/unknownKey/);
    expect(() =>
      structural.diaphragmCollectorBlock({
        ...valid,
        segments: [{ id: "SW-1", start_ft: 10, end_ft: 30 }, { id: "SW-2", start_ft: 25, end_ft: 50 }],
      }),
    ).toThrow(/overlaps/);
  });

  it("chunks segments_json automatically in diaphragmCollectorBlock when many segments are supplied", () => {
    const block = structural.diaphragmCollectorBlock({
      mark: "Grid Line B",
      line_length_ft: 240,
      diaphragm_reaction_kip: { value: 240, source: SRC },
      segments: Array.from({ length: 12 }, (_, idx) => ({
        id: `SHEAR-WALL-SEG-${idx + 1}`,
        start_ft: idx * 20 + 2,
        end_ft: idx * 20 + 12,
      })),
    });
    expect(block.template).toBe("struct.asce7_diaphragm_collector");
    expect(block.options.segments_json).toBeUndefined();
    expect(block.options.segments_json_0).toBeDefined();
    expect(block.options.segments_json_1).toBeDefined();
  });
});
