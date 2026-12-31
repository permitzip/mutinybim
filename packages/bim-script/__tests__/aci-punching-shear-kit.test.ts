/**
 * @jest-environment node
 *
 * Script-kit exposure tests for `structural.aciPunchingShearCheck` and
 * `structural.aciPunchingShearBlock`: execution on an empty model, live calc
 * sheet block placement & render, option validation, reference discovery, and
 * standalone type-checking of both inline examples against `kitDeclarations()`.
 */
import { asRevision, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import {
  defineScript,
  documents,
  KIT_ENTRIES,
  kitDeclarations,
  runScript,
  searchReference,
  sliceModel,
  structural,
  units,
} from "../src";
import { typeCheck } from "./support/type-check";

installFirstPartyAddOns();

function emptyModel(): ModelState {
  return {
    modelId: "aci-punching-shear-kit-test",
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

describe("structural.aciPunchingShearCheck & aciPunchingShearBlock", () => {
  it("runs a PASS interior check, FAIL edge+Mu check, and places a live calc block on an empty model", async () => {
    const script = defineScript({
      kind: "layout",
      reads: { levels: true, kinds: ["sheet", "drawing_item"] },
      parameters: {},
      run(ctx) {
        const interiorSpec = {
          mark: "C-1 (Interior)",
          column_location: "interior" as const,
          c1_in: 20,
          c2_in: 20,
          d_in: 8,
          fc_psi: { value: 4000, source: "Project structural notes" },
          vu_kip: 140,
        };
        const edgeSpec = {
          mark: "E-1 (Edge)",
          column_location: "edge" as const,
          c1_in: 18,
          c2_in: 18,
          d_in: 7.5,
          fc_psi: { value: 4000, source: "Project structural notes" },
          vu_kip: 75,
          mu_kip_ft: 90,
        };
        const interior = structural.aciPunchingShearCheck(ctx, interiorSpec);
        const edge = structural.aciPunchingShearCheck(ctx, edgeSpec);
        const sheet = documents.sheet(ctx, { number: "S-PS1", name: "TWO-WAY PUNCHING SHEAR" });
        const b1 = structural.aciPunchingShearBlock(interiorSpec);
        const b2 = structural.aciPunchingShearBlock(edgeSpec);
        const id1 = documents.placeCalcBlock(ctx, sheet, b1.template, { x: units.mm(25), y: units.mm(25) }, { title: "C-1 INTERIOR", options: b1.options });
        const id2 = documents.placeCalcBlock(ctx, sheet, b2.template, { x: units.mm(210), y: units.mm(25) }, { title: "E-1 EDGE", options: b2.options });
        ctx.report("results", {
          interiorStatus: interior.status,
          interiorUtil: Math.round(interior.utilization * 1000) / 1000,
          edgeStatus: edge.status,
          edgeUtil: Math.round(edge.utilization * 1000) / 1000,
          sheet,
          blocks: [id1, id2],
          templates: [b1.template, b2.template],
        });
      },
    });

    const m0 = emptyModel();
    const features = Object.values(PROTOCOL_FEATURES);
    const out = await runScript(script, { slice: sliceModel(m0, script.manifest.reads, [], features), values: {}, scriptHash: "sha256:aci-ps" });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    const report = out.report?.[0]?.value as {
      interiorStatus: string;
      interiorUtil: number;
      edgeStatus: string;
      edgeUtil: number;
      templates: string[];
    };
    expect(report.interiorStatus).toBe("PASS");
    expect(report.interiorUtil).toBeCloseTo(0.824, 2);
    expect(report.edgeStatus).toBe("FAIL");
    expect(report.edgeUtil).toBeCloseTo(1.283, 2);
    expect(report.templates).toEqual(["struct.aci_punching_shear", "struct.aci_punching_shear"]);

    // Apply edits to the model and confirm the calc blocks were created cleanly.
    const m1 = withUpgradePolicy(() => true, () =>
      out.batches.flatMap((b) => b.commands).reduce((m, cmd) => {
        const applied = executeCommand(m, cmd);
        if (!applied.ok) throw new Error(applied.error.message);
        return { ...applied.model, revision: asRevision(m.revision + 1) };
      }, m0),
    );
    const blocks = Object.values(m1.elements).filter((e) => e.kind === "drawing_item");
    expect(blocks).toHaveLength(2);
  });

  it("refuses unknown top-level and nested fc_psi options upfront", () => {
    const stubCtx = { edit: () => undefined, id: () => "x", report: () => undefined } as unknown as Parameters<typeof structural.aciPunchingShearCheck>[0];
    expect(() =>
      structural.aciPunchingShearCheck(stubCtx, {
        column_location: "interior",
        c1_in: 20,
        c2_in: 20,
        d_in: 8,
        fc_psi: { value: 4000, source: "Notes" },
        vu_kip: 100,
        bogusKey: 1,
      } as never),
    ).toThrow(/bogusKey/);

    expect(() =>
      structural.aciPunchingShearBlock({
        column_location: "interior",
        c1_in: 20,
        c2_in: 20,
        d_in: 8,
        fc_psi: { value: 4000, source: "Notes", extraNested: 1 } as never,
        vu_kip: 100,
      }),
    ).toThrow(/extraNested/);
  });

  it("is discoverable via searchReference without regressing documents.underlays ranking", () => {
    const psHits = searchReference("ACI 318 punching shear unbalanced moment", 5).map((h) => h.name);
    expect(psHits).toContain("structural.aciPunchingShearCheck");
    const blockHits = searchReference("punching shear calc block sheet", 5).map((h) => h.name);
    expect(blockHits).toContain("structural.aciPunchingShearBlock");
    const underlayHits = searchReference("which PDF pages are linked", 3).map((h) => h.name);
    expect(underlayHits).toContain("documents.underlays");
  });

  it("inline reference examples compile cleanly against kitDeclarations()", () => {
    const decls = kitDeclarations();
    for (const name of ["structural.aciPunchingShearCheck", "structural.aciPunchingShearBlock"] as const) {
      const entry = KIT_ENTRIES.find((e) => e.name === name);
      expect(entry?.example).toBeTruthy();
      const findings = typeCheck(
        new Map([
          ["/kit/bim-script.d.ts", decls],
          [`/ex/${name}.ts`, entry!.example],
        ]),
        { skipLibCheck: false },
      );
      expect(findings).toEqual([]);
    }
  }, 120_000);
});
