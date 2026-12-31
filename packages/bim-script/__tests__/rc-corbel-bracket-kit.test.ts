// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Script-kit exposure for ACI 318-19 §16.5 Concrete Corbel & Bracket Design
 * (`structural.rcCorbelBracket`, `structural.rcCorbelBracketBlock`), upfront
 * `assertKnownOptions` refusal, live calc sheet block placement, layout check,
 * and pack-decoupled import check.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import {
  checkScriptOutput,
  defineScript,
  documents,
  runScript,
  sliceModel,
  structural,
  type RcCorbelBracketSpec,
  type ScriptContext,
} from "../src";
import corbelExample from "../examples/rc-corbel-bracket";

installFirstPartyAddOns();

const EMPTY_MODEL: ModelState = {
  modelId: "rc-corbel-bracket-kit-test",
  revision: 1 as Revision,
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];

const COR1_SPEC: RcCorbelBracketSpec = {
  mark: "COR-1",
  width_in: 16,
  depth_at_face_in: 22,
  effective_depth_in: 20,
  depth_at_outer_bearing_in: 12,
  shear_span_in: 6,
  bearing_plate_width_in: 14,
  bearing_plate_length_in: 6,
  fc_psi: 5000,
  fy_psi: 60000,
  concrete_type: "normalweight",
  interface_condition: "monolithic",
  vu_kips: 90,
  nuc_kips: 20,
  provided_asc_in2: 2.4,
  provided_ah_in2: 1.2,
};

describe("structural.rcCorbelBracket and structural.rcCorbelBracketBlock", () => {
  it("keeps kit-rc-corbel-bracket.ts completely decoupled from @permitzip/bim-pack-structural", () => {
    const src = readFileSync(path.join(__dirname, "../src/kit-rc-corbel-bracket.ts"), "utf8");
    expect(src).not.toContain("@permitzip/bim-pack-structural");
  });

  it("runs structural.rcCorbelBracket read-only on an empty model and returns exact ACI 318-19 results", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const cor1 = structural.rcCorbelBracket(ctx, COR1_SPEC);
        const cor2 = structural.rcCorbelBracket(ctx, {
          mark: "COR-2",
          width_in: 14,
          depth_at_face_in: 20,
          effective_depth_in: 18,
          depth_at_outer_bearing_in: 11,
          shear_span_in: 5.5,
          bearing_plate_width_in: 12,
          bearing_plate_length_in: 6,
          fc_psi: 5000,
          fy_psi: 60000,
          concrete_type: "sand_lightweight",
          interface_condition: "monolithic",
          vu_kips: 75,
          nuc_kips: 5,
          provided_asc_in2: 2.0,
          provided_ah_in2: 0.8,
        });
        ctx.report("Corbels", {
          cor1Status: cor1.status,
          cor1AscReq: Math.round(cor1.detail.ascReqIn2 * 1000) / 1000,
          cor1AhReq: Math.round(cor1.detail.ahReqIn2 * 1000) / 1000,
          cor1PhiVnMax: cor1.detail.phiVnMaxKips,
          cor1PhiBn: cor1.detail.phiBnKips,
          cor2Status: cor2.status,
          cor2NucDesign: cor2.detail.nucDesignKips,
          cor2NucMinGoverned: cor2.detail.nucMinGoverned,
          cor2PhiVnMax: cor2.detail.phiVnMaxKips,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(EMPTY_MODEL, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:rc-corbel-bracket-kit-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
    const report = out.report?.find((r) => r.label === "Corbels")?.value as Record<string, unknown>;
    expect(report).toEqual({
      cor1Status: "PASS",
      cor1AscReq: 1.397,
      cor1AhReq: 0.476,
      cor1PhiVnMax: expect.closeTo(211.2, 2),
      cor1PhiBn: expect.closeTo(232.05, 2),
      cor2Status: "PASS",
      cor2NucDesign: 15,
      cor2NucMinGoverned: true,
      cor2PhiVnMax: expect.closeTo(135.03, 2),
    });
  });

  it("runs the rc-corbel-bracket example placing two side-by-side live blocks with zero overlaps and zero out-of-bounds", async () => {
    const out = await runScript(corbelExample, {
      slice: sliceModel(EMPTY_MODEL, corbelExample.manifest.reads, [], FEATURES),
      values: { sheet: "S-776" },
      scriptHash: "sha256:rc-corbel-bracket-example-test",
    });
    expect(out.kind).toBe("edits");
    let afterModel: ModelState | null = null;
    const check = checkScriptOutput(EMPTY_MODEL, out, {
      features: FEATURES,
      pictures: false,
      onAfterEdits: (after) => {
        afterModel = after;
      },
    });
    expect(check.ok).toBe(true);
    if (!check.ok || !afterModel) return;

    // Inspect sheet layout on the resulting model to confirm side-by-side fit
    const inspectScript = defineScript({
      kind: "layout",
      reads: { kinds: ["sheet", "drawing_item", "viewport"] },
      parameters: {},
      run(ctx) {
        const layout = documents.inspectSheetLayout(ctx, "S-776");
        ctx.report("Layout", {
          itemCount: layout.items.length,
          overlaps: layout.overlaps.length,
          outOfBounds: layout.outOfBounds.length,
          paper: layout.paper,
        });
      },
    });
    const inspectOut = await runScript(inspectScript, {
      slice: sliceModel(afterModel, inspectScript.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:rc-corbel-layout-inspect",
    });
    const layoutReport = inspectOut.report?.find((r) => r.label === "Layout")?.value as {
      itemCount: number;
      overlaps: number;
      outOfBounds: number;
    };
    expect(layoutReport.itemCount).toBe(2);
    expect(layoutReport.overlaps).toBe(0);
    expect(layoutReport.outOfBounds).toBe(0);
  });

  it("refuses unknown options upfront before calling ctx.calc or building block options", () => {
    const calc = jest.fn();
    const fakeCtx = { calc, edit: () => undefined, id: () => "x", report: () => undefined } as unknown as ScriptContext;

    expect(() => structural.rcCorbelBracket(fakeCtx, { ...COR1_SPEC, widthIn: 16 } as unknown as RcCorbelBracketSpec)).toThrow(/widthIn/);
    expect(calc).not.toHaveBeenCalled();

    expect(() => structural.rcCorbelBracketBlock({ ...COR1_SPEC, vuKips: 90 } as unknown as RcCorbelBracketSpec)).toThrow(/vuKips/);
    expect(() => structural.rcCorbelBracketBlock({ ...COR1_SPEC, bearing_plate_width_in: 20 })).toThrow(/bearing_plate_width_in/);
    expect(() => structural.rcCorbelBracketBlock({ ...COR1_SPEC, cover_to_tie_centroid_in: 2 })).toThrow(/not both/);
  });
});
