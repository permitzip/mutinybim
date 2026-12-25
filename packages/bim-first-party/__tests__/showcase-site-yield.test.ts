// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Showcase sheet C-118: Parcel B-1's site yield from stated controls. The
 * sheet prints the controls with their sources, every step, the binding
 * control, and the unverified FAR as a not-checked result. Its text matches
 * what the read works on the shipped Showcase, and it prints cleanly.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { buildSheetSceneFor, sheetProof } from "@permitzip/bim-kernel";
import { WHOLE_MODEL_READ_SCOPE } from "@permitzip/bim-pack";
import { evaluateSiteYield } from "@permitzip/bim-pack-civil";
import { SHOWCASE_SITE_YIELD_INPUT, SITE_YIELD_SHEET } from "../src/seed/showcase-site-yield";

installFirstPartyAddOns();

describe("Showcase C-118: site yield study", () => {
  const model = createShowcaseDemoModel();

  it("prints the controls, steps, binding control and not-checked result the read works", () => {
    const study = evaluateSiteYield(model, SHOWCASE_SITE_YIELD_INPUT, WHOLE_MODEL_READ_SCOPE);
    if ("refused" in study) throw new Error(study.refused);
    expect(study).toMatchObject({ state: "not_checked", unverified: ["FAR limit"], storeys: 5, units: 26, stalls: 26, binding: ["far"] });
    const sheet = model.elements[SITE_YIELD_SHEET];
    expect(sheet).toMatchObject({ kind: "sheet", number: "C-118" });
    const text = (buildSheetSceneFor(model, SITE_YIELD_SHEET, { projectName: "Showcase" }).textBlocks ?? [])
      .flatMap((b) => b.layout.lines.map((l) => l.pieces.map((p) => p.text).join(""))).join("\n");
    expect(text).toContain(study.bindingMessage!);
    expect(text).toContain("NOT CHECKED (UNVERIFIED)");
    expect(text).toContain("UNVERIFIED");
    for (const step of study.steps) expect(text).toContain(step.label);
  });

  it("prints without collisions, overhangs or overlaps", () => {
    const proof = sheetProof(model, SITE_YIELD_SHEET, { projectName: "Showcase" });
    expect(proof.counts.collision).toBe(0);
    expect(proof.counts.viewport_overhang).toBe(0);
    expect(proof.counts.viewport_overlap).toBe(0);
    expect(proof.counts.title_block_overflow).toBe(0);
  });
});
