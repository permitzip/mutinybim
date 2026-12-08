/** @jest-environment node */
import { DEFAULT_SETTINGS, UNDERLAYS_CAD_3D_FEATURE, asRevision, type ModelState } from "@permitzip/bim-kernel";
import { building, defineScript, documents, runScript, sliceModel, units } from "../src";

it("reports the supplied original file digest without treating an unpinned linked drawing as checked", async () => {
  const model: ModelState = { modelId: "cad-source-test", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const digest = "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  const script = defineScript({
    kind: "layout",
    reads: { levels: true, kinds: ["drawing_underlay"] },
    parameters: {},
    run(ctx) {
      const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.mm(0) });
      const host = { kind: "level", level } as const;
      const vectors = { layers: [{ name: "0" }], segments: [{ x1: 0, y1: 0, x2: 100, y2: 0 }] };
      documents.linkCad(ctx, { name: "Pinned.dxf", format: "dxf", host, vectors, sourceFileDigest: digest });
      documents.linkCad(ctx, { name: "No source record.dxf", format: "dxf", host, vectors });
      ctx.report("CAD sources", documents.underlays(ctx));
    },
  });
  const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], [UNDERLAYS_CAD_3D_FEATURE]), values: {}, scriptHash: "sha256:cad-source" });
  expect(output.kind).toBe("edits");
  if (output.kind !== "edits") throw new Error("expected editable preview");
  const insertions = output.batches.flatMap((batch) => batch.commands).filter((command) => command.type === "place_underlay");
  expect(insertions[0]?.source).toHaveProperty("sourceFileDigest", digest);
  expect(insertions[1]?.source).not.toHaveProperty("sourceFileDigest");
  const rows = output.report?.find((report) => report.label === "CAD sources")?.value;
  expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Pinned.dxf", sourceFileDigest: digest })]));
  expect((rows as readonly unknown[]).find((row) => (row as { name?: string })?.name === "No source record.dxf")).not.toHaveProperty("sourceFileDigest");
});
