// SPDX-License-Identifier: Apache-2.0
import type { AudienceEvidence, AudienceFindingCode } from "@permitzip/bim-kernel";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, type PDFObject } from "pdf-lib";

const name = (s: string) => PDFName.of(s);
const field = (dict: PDFDict, key: string) => dict.lookupMaybe(name(key), PDFName)?.decodeText();
const standardMeta = new Set(["Title", "Author", "Subject", "Keywords", "Creator", "Producer", "CreationDate", "ModDate", "Trapped"]);
const knownText = new Set(["Title", "Author", "Subject", "Keywords", "Creator", "Producer", "CreationDate", "ModDate", "Contents", "T", "Subj", "Alt", "ActualText",
  "URI", "UF", "F", "TU", "TM", "V", "DV", "NM", "Desc"]);
const opaqueFields = ["AcroForm", "OpenAction", "AA", "JavaScript", "RichMediaContent", "OCProperties", "XFA", "AF", "Metadata"];
const textFonts = new Set(["Type0", "Type1", "MMType1", "TrueType", "CIDFontType0", "CIDFontType2"]);

/** Record streams needed by page text or supported font resources. An object does not select its own role. */
function supportedStreams(doc: PDFDocument): ReadonlySet<PDFRawStream> {
  const found = new Set<PDFRawStream>();
  const fonts = new Set<PDFDict>();
  const lookup = (object: PDFObject | undefined) => doc.context.lookup(object);
  const include = (object: PDFObject | undefined) => {
    const stream = lookup(object);
    if (stream instanceof PDFRawStream) found.add(stream);
  };
  const collectFont = (object: PDFObject | undefined): void => {
    const font = lookup(object);
    if (!(font instanceof PDFDict) || fonts.has(font) || field(font, "Type") !== "Font") return;
    const kind = field(font, "Subtype");
    if (!kind || !textFonts.has(kind)) return;
    fonts.add(font);
    for (const key of ["ToUnicode", "Encoding", "CIDToGIDMap"]) include(font.get(name(key)));
    const descriptor = lookup(font.get(name("FontDescriptor")));
    if (descriptor instanceof PDFDict && field(descriptor, "Type") === "FontDescriptor") {
      for (const key of ["FontFile", "FontFile2", "FontFile3", "CIDSet"]) include(descriptor.get(name(key)));
    }
    const descendants = kind === "Type0" ? lookup(font.get(name("DescendantFonts"))) : undefined;
    // A Type 0 font has one descendant CID font. Do not follow arbitrary resource graphs.
    if (descendants instanceof PDFArray && descendants.size() === 1) {
      const child = lookup(descendants.get(0));
      if (child instanceof PDFDict && ["CIDFontType0", "CIDFontType2"].includes(field(child, "Subtype") ?? "")) collectFont(child);
    }
  };
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    if (contents instanceof PDFArray) for (const member of contents.asArray()) include(member);
    else include(contents);
    const resources = lookup(page.node.Resources()?.get(name("Font")));
    if (resources instanceof PDFDict) for (const [, font] of resources.entries()) collectFont(font);
  }
  return found;
}

/** Checks non-page-text surfaces of the exact source PDF, including retained indirect objects. */
export async function inspectAudiencePdfSurfaces(bytes: Uint8Array, artifactId: string): Promise<AudienceEvidence[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const evidence: AudienceEvidence[] = [];
  const info = doc.context.trailerInfo.Info;
  const objects = doc.context.enumerateIndirectObjects();
  if (objects.length > 15_000) return [{ artifactId, at: "PDF object table", observation: "unsupported_surface" }];
  const supported = supportedStreams(doc);
  for (const [ref, object] of objects) {
    const base = `PDF object ${ref.objectNumber} ${ref.generationNumber}`;
    const trail = new Set<PDFDict | PDFArray>();
    const inspect = (v: unknown, at: string, depth: number, inMetadata = false): void => {
      const observe = (spot: string, observation: AudienceFindingCode) => evidence.push({ artifactId, at: spot, observation });
      if (evidence.length > 20_000 || depth > 12) { observe(at, "unsupported_surface"); return; }
      if (v instanceof PDFString || v instanceof PDFHexString) {
        const text = v.decodeText();
        if (text.length > 10_000) observe(at, "unsupported_surface");
        else if (text) evidence.push({ artifactId, at, text });
        return;
      }
      if (v instanceof PDFRawStream) {
        if (field(v.dict, "Type") === "EmbeddedFile") observe(at + " stream", "embedded_file");
        else if (field(v.dict, "Subtype") === "Image") observe(at + " image", "unsupported_surface");
        else if (!supported.has(v)) observe(at.slice(0, 168) + " stream without a supported role", "unsupported_surface");
        inspect(v.dict, at, depth + 1);
        return;
      }
      if (!(v instanceof PDFDict || v instanceof PDFArray) || trail.has(v)) return;
      trail.add(v);
      if (v instanceof PDFArray) {
        for (let i = 0; i < v.size(); i++) inspect(v.get(i), `${at} item ${i + 1}`.slice(0, 180), depth + 1);
        return;
      }
      if (field(v, "Type") === "Filespec" || field(v, "Subtype") === "FileAttachment" || v.has(name("EF")) || v.has(name("EmbeddedFiles"))) {
        observe(at + " embedded file", "embedded_file");
      }
      for (const [i, [key, child]] of v.entries().entries()) {
        const k = key.decodeText();
        const loc = `${at} /${knownText.has(k) || opaqueFields.includes(k) ? k : `entry-${i + 1}`}`.slice(0, 180);
        if (opaqueFields.includes(k) || (inMetadata && !standardMeta.has(k))) observe(loc, "unsupported_surface");
        if (inMetadata && ["Author", "Subject", "Keywords"].includes(k) &&
            (!(child instanceof PDFString || child instanceof PDFHexString) || child.decodeText().trim().length > 0)) observe(loc, "unreviewed_metadata");
        // Indirect values are scanned at their own object number. This covers direct PDF dictionary/annotation strings.
        inspect(child, loc, depth + 1);
      }
    };
    inspect(object, info === ref ? "PDF document information" : base, 0, info === ref);
  }
  return evidence;
}
