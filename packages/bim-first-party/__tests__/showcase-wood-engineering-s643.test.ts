/**
 * @jest-environment node
 *
 * S-643 to S-645: they print clean, a cut the NDS bars is named, the truss carries the analysis's reactions, and the
 * floor's load path reaches its footings.
 */
import { sheetProof } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { lateralSheetSpec, woodEngineeringOf } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { WOOD_ENGINEERING_IDS as IDS, WOOD_ENGINEERING_SHEETS } from "../src/seed/showcase-wood-engineering";

const model = createShowcaseDemoModel("s643");
const inPack = <T>(work: () => T): T => withModelStatePacks(model, work);
const read = (id: string) => { const el = model.elements[id]; const r = el && inPack(() => woodEngineeringOf(model.elements, el)); if (!r) throw new Error(`no check ${id}`); return r; };

describe("Showcase S-643 to S-645", () => {
  it.each(Object.values(WOOD_ENGINEERING_SHEETS))("prints %s clean", (sheet) => {
    expect(inPack(() => sheetProof(model, sheet).findings)).toEqual([]);
  });
  it("names the notch in the joist's middle third, though its strength is within the limit", () => {
    const r = read(IDS.joist);
    expect(r).toMatchObject({ status: "fails", stale: false });
    expect(r.notPermitted).toMatch(/middle third/);
    expect(r.utilisation).toBeLessThan(1);
  });
  it("the truss carries the reactions of its own analysis", () => {
    expect(read(IDS.analysis).findings.map((f) => f.code)).toEqual(["fails"]);
  });
  it("the floor's walls all reach a footing", () => {
    const s = inPack(() => lateralSheetSpec(model, { subjectId: IDS.lateral, options: { show: "checks" } } as never));
    if ("refused" in s) throw new Error(s.refused);
    expect(s.sections?.find((x) => x.title === "Findings")?.rows.filter((row) => row[0] === "error")).toEqual([]);
  });
});
