/** @jest-environment node */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument } from "pdf-lib";
import { inspectAudiencePdfSurfaces } from "../src/audience-pdf-surfaces";

it("keeps valid embedded text fonts in scope but blocks a second, unreferenced stream", async () => {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(await readFile(join(__dirname, "../fonts/LiberationSans-Regular.ttf")), { subset: true });
  doc.addPage().drawText("Searchable synthetic text", { font });
  const clean = await inspectAudiencePdfSurfaces(await doc.save(), "clean");
  expect(clean.filter((record) => record.observation)).toEqual([]);
  const unreferenced = doc.context.register(doc.context.flateStream("Synthetic retained data", { Subtype: "CIDFontType2" }));
  const reviewed = await inspectAudiencePdfSurfaces(await doc.save(), "retained");
  expect(reviewed.filter((record) => record.observation)).toEqual([{
    artifactId: "retained", at: `PDF object ${unreferenced.objectNumber} ${unreferenced.generationNumber} stream without a supported role`, observation: "unsupported_surface",
  }]);
});
