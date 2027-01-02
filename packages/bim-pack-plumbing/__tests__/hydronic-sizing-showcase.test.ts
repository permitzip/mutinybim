// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Sheet M-224's heating water loop sized from its flow (#4851): coils at 5, 15 and 30 gpm on mains all drawn
 * 2 in. steel. The supply, by Darcy-Weisbach at 180 °F, needs 1, 1-1/4 and 2-1/2 in.; the return, by
 * Hazen-Williams, 1, 1-1/2 and 2-1/2 in. Both live blocks on the sheet fail until the pipe is resized.
 */
import { asElementId } from "@permitzip/bim-kernel";
import { evaluateCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { HYDRONIC_PIPE_SIZING_TEMPLATE_ID, hydronicPipeSizingSpec, sizeHydronicSystem } from "../src";

installFirstPartyAddOns();

describe("Showcase M-224 heating water pipe sizing", () => {
  const model = createShowcaseDemoModel("showcase-hydronic-sizing");
  const needed = (systemId: string) => {
    const r = sizeHydronicSystem(model, systemId);
    if (!r.ok) throw new Error(r.reason);
    return Object.fromEntries(r.sizing.proposals.map((p) => [p.carries, p.proposed]));
  };

  it("sizes the supply by Darcy-Weisbach and the return by Hazen-Williams", () => {
    expect(needed("sys-m224-hws")).toEqual({ "5 gpm": "1", "15 gpm": "1-1/4", "50 gpm": "2-1/2" });
    expect(needed("sys-m224-hwr")).toEqual({ "5 gpm": "1", "15 gpm": "1-1/2", "50 gpm": "2-1/2" });
  });

  it.each([["supply", "sys-m224-hws", 1], ["return", "sys-m224-hwr", 1]])("the %s block on the sheet counts the main as too small and fails", (port, systemId, undersized) => {
    expect(model.elements[`calc-m224-${port}-sizing`]).toBeDefined();
    const spec = hydronicPipeSizingSpec(model, { subjectId: asElementId(systemId) });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.template).toBe(HYDRONIC_PIPE_SIZING_TEMPLATE_ID);
    const evaluated = evaluateCalcSheet(model, spec, { tables: { table: () => null }, limits: {} });
    if ("refused" in evaluated) throw new Error(evaluated.refused);
    expect(evaluated.missing).toEqual([]);
    expect(evaluated.values).toMatchObject({ flow: 50, pipes: 3, max_friction: 4, undersized, oversized: 2, not_checked: 0, passes: 0 });
  });

  it("refuses a system that isn't heating or chilled water", () => {
    expect(hydronicPipeSizingSpec(model, { subjectId: asElementId("sys-san") })).toEqual({ refused: expect.stringMatching(/isn't a heating or chilled water system/) });
  });
});
