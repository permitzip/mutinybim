// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Script kit exposure (`structural.loadCombinationEnvelope` and
 * `structural.loadCombinationsBlock`), option-key validation (`assertKnownOptions`),
 * and `searchReference` discovery checks for ASCE 7-22 load combinations (#2318).
 */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { evaluateCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { PackSet, bindModelPacks, installedFirstPartyPacks } from "@permitzip/bim-pack";
import { loadCombinationsSheetSpec } from "@permitzip/bim-pack-structural";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { defineScript, documents, runScript, searchReference, sliceModel, structural, units } from "../src";

const PACKS = PackSet.create([...installedFirstPartyPacks()]);
const SRC = "synthetic script test basis";
const s = (value: number) => ({ value, source: SRC });

describe("structural.loadCombinationEnvelope & structural.loadCombinationsBlock", () => {
  it("runs through runScript, evaluates LRFD + ASD + overstrength, and places a valid live calc block", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const spec = {
          method: "both" as const,
          unit: "kip",
          loads: { D: s(50), L: s(20), S: s(20), Eh: s(60) },
          liveFactorInCompanion: 0.5 as const,
          snowFactorInSeismic: 0.15 as const,
          sds: s(1.0),
          rho: s(1.3),
          omega0: s(3.0),
        };
        const env = structural.loadCombinationEnvelope(ctx, spec);
        ctx.report("envelope", {
          calc: env.calc,
          lrfdMax: env.lrfd?.envelope.governingMax.value,
          lrfdMin: env.lrfd?.envelope.governingMin.value,
          lrfdReversal: env.lrfd?.envelope.hasReversal,
          lrfdOverstrengthMax: env.lrfd?.overstrengthEnvelope?.governingMax.value,
          asdMax: env.asd?.envelope.governingMax.value,
          asdMin: env.asd?.envelope.governingMin.value,
          warnings: env.warnings,
        });
        const block = structural.loadCombinationsBlock({ ...spec, mark: "SW-1" });
        const sheet = documents.sheet(ctx, { number: "S-901", name: "LOAD COMBINATIONS" });
        documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(20) }, {
          title: "ASCE 7-22 LOAD COMBINATIONS",
          options: block.options,
        });
      },
    });

    const empty: ModelState = { modelId: "load-combos-kit-test", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    bindModelPacks(empty.modelId, PACKS);
    const out = await runScript(script, {
      slice: sliceModel(empty, script.manifest.reads, [], [...SERVER_FEATURES]),
      values: {},
      scriptHash: "sha256:load-combinations-kit-test",
      packs: PACKS,
    });
    expect(out.report).toEqual([
      {
        label: "envelope",
        value: {
          calc: "struct.load_combinations",
          lrfdMax: 161,
          lrfdMin: -43,
          lrfdReversal: true,
          lrfdOverstrengthMax: 263,
          asdMax: 113.2,
          asdMin: -31.6,
          warnings: [],
        },
      },
    ]);
    const block = structural.loadCombinationsBlock({
      method: "both",
      unit: "kip",
      loads: { D: s(50), L: s(20), S: s(20), Eh: s(60) },
      sds: s(1.0),
      rho: s(1.3),
      omega0: s(3.0),
      mark: "SW-1",
    });
    const spec = loadCombinationsSheetSpec({ options: block.options });
    if ("refused" in spec) throw new Error(spec.refused);
    const ev = evaluateCalcSheet(empty, spec, { tables: { table: () => null }, limits: {} });
    if ("refused" in ev) throw new Error(ev.refused);
    // No exception requested on this second block. Use all 20 kip of L.
    expect(ev.values.lrfd_governing_max).toBeCloseTo(1.4 * 50 + 20 + 0.15 * 20 + 1.3 * 60, 2);
    const reduced = loadCombinationsSheetSpec({ options: { ...block.options, live_factor_in_companion: 0.5 } });
    if ("refused" in reduced) throw new Error(reduced.refused);
    const selected = evaluateCalcSheet(empty, reduced, { tables: { table: () => null }, limits: {} });
    if ("refused" in selected) throw new Error(selected.refused);
    expect(selected.values.lrfd_governing_max).toBeCloseTo(161, 2);
  });

  it("refuses unknown top-level and nested option keys before invoking ctx.calc", () => {
    const calc = jest.fn();
    const fakeCtx = { calc } as never;
    const base = { unit: "kip", loads: { D: s(10), H: s(5) } };

    expect(() => structural.loadCombinationEnvelope(fakeCtx, { ...base, badKey: 1 } as never)).toThrow(/badKey/);
    expect(() => structural.loadCombinationEnvelope(fakeCtx, { unit: "kip", loads: { D: s(10), X: s(1) } as never })).toThrow(/loads.*X/);
    expect(() => structural.loadCombinationEnvelope(fakeCtx, { unit: "kip", loads: { D: { value: 10, source: SRC, extra: 1 } as never } })).toThrow(/extra/);
    expect(() => structural.loadCombinationEnvelope(fakeCtx, { ...base, earthFactor: { max: 1.6, min: 0.9, oops: 1 } as never })).toThrow(/oops/);
    expect(() => structural.loadCombinationsBlock({ ...base, typoMark: "A" } as never)).toThrow(/typoMark/);
    expect(calc).not.toHaveBeenCalled();
  });

  it("keeps searchReference discovery accurate for ASCE 7-22 load combinations and preserves PDF underlay ranking", () => {
    const q1 = searchReference("ASCE 7-22 load combinations LRFD ASD envelope", 8).map((h) => h.name);
    expect(q1.slice(0, 5)).toContain("structural.loadCombinationEnvelope");

    const q2 = searchReference("seismic overstrength combinations omega0", 8).map((h) => h.name);
    expect(q2.slice(0, 5)).toContain("structural.loadCombinationEnvelope");

    const q3 = searchReference("load combinations calc block", 8).map((h) => h.name);
    expect(q3.slice(0, 5)).toContain("structural.loadCombinationsBlock");

    // Required non-regression check: PDF underlays stays in top 3.
    const pdfHits = searchReference("which PDF pages are linked", 5).map((h) => h.name);
    expect(pdfHits.slice(0, 3)).toContain("documents.underlays");
  });
});
