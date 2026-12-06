import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { audienceWithheld as kernelAudienceWithheld } from "@permitzip/bim-kernel";
import { defineScript, documents, runScript, sliceModel } from "../src";

describe("documents.audienceWithheld on fail-closed slices", () => {
  const model = createShowcaseDemoModel("audience-withheld-slice-test");

  test("reports exact withheld counts for outside, firm:gc, and firm:mep-eor on Showcase Campus while exposing zero private note text", async () => {
    const slice = sliceModel(model, { kinds: ["determination", "rfi", "submittal", "rule", "sheet", "part_instance"] }, [], [], {}, { includePrivateNotes: false });
    expect(slice.includePrivateNotes).toBeUndefined();
    expect(JSON.stringify(slice)).not.toContain("privateNote");
    expect(JSON.stringify(slice)).not.toContain("privateNotes");
    expect(slice.audienceWithheld?.outside.notes).toBeGreaterThan(0);

    const script = defineScript({
      kind: "layout",
      reads: { kinds: ["determination", "rfi", "submittal", "rule", "sheet", "part_instance"] },
      parameters: {},
      run(ctx) {
        ctx.report("withheld", {
          outside: documents.audienceWithheld(ctx),
          gc: documents.audienceWithheld(ctx, "firm:gc"),
          mep: documents.audienceWithheld(ctx, "firm:mep-eor"),
        });
      },
    });
    const output = await runScript(script, { slice, values: {}, scriptHash: "test-audience-withheld" });
    const rep = output.report?.[0]?.value as {
      outside: { records: number; notes: number };
      gc: { records: number; notes: number };
      mep: { records: number; notes: number };
    };
    expect(rep.outside.notes).toBeGreaterThan(0);
    expect(rep.outside.records).toBeGreaterThan(0);
    expect(rep.gc.notes).toBeLessThan(rep.outside.notes);
    expect(rep.mep.notes).toBeLessThan(rep.outside.notes);

    // Matches full kernel count for the exact sliced subset
    const slicedFull = { ...model, elements: Object.fromEntries(Object.keys(slice.elements).map((id) => [id, model.elements[id]!])) };
    expect(rep.outside).toEqual(kernelAudienceWithheld(slicedFull, { readerPartyId: null }));
    expect(rep.gc).toEqual(kernelAudienceWithheld(slicedFull, { readerPartyId: "firm:gc" }));
    expect(rep.mep).toEqual(kernelAudienceWithheld(slicedFull, { readerPartyId: "firm:mep-eor" }));
  });
});
