import { CadDictionary, ClipType, ImageDefinition, ImageDisplayFlags, PdfUnderlay, PdfUnderlayDefinition, RasterImage, UnderlayDisplayFlags, XY, XYZ } from "@node-projects/acad-ts";
import { PICTURE_LIMITS, readPictureFile, type SheetImage, type Vec2 } from "@permitzip/bim-kernel";
import type { CadDrawing } from "./cad-drawing";
import type { CadPlace } from "./cad-scene";

/** The host prints each PDF frame on its own page, including its rotation and crop. */
export type CadReference = { readonly name: string } & ({ readonly data: Uint8Array } | { readonly page: SheetImage });

function picture(uri: string | undefined) {
  if (!uri || uri.length > 2 * PICTURE_LIMITS.bytes || !/^data:image\/(png|jpe?g);base64,/i.test(uri)) return;
  let data: Uint8Array;
  try {
    data = Uint8Array.from(atob(uri.slice(uri.indexOf(",") + 1)), c => c.charCodeAt(0));
  } catch {
    return;
  }
  const info = readPictureFile(data);
  if ("problem" in info || info.mime === "image/webp") return;
  return { data, ...info };
}

/** Relative basenames only. Never open a path or URL supplied by a drawing. */
export class CadReferences {
  readonly files: CadReference[] = [];
  readonly warnings: string[] = [];
  private readonly pictures = new Map<string, ImageDefinition>();

  constructor(private readonly drawing: CadDrawing, private readonly supportsPdf: boolean) {}

  private dictionary(name: string): CadDictionary {
    const root = this.drawing.doc.rootDictionary;
    if (!root) throw new Error("The CAD writer made a drawing without a root dictionary.");
    const existing = root.getEntry<CadDictionary>(name);
    if (existing) return existing;
    const dict = new CadDictionary(name);
    root.add(dict);
    return dict;
  }

  place(images: readonly SheetImage[], { space, mapPt }: Pick<CadPlace, "space" | "mapPt">): void {
    for (const image of images) {
      const { at, size, corners, uri } = image;
      const key = `reference-${this.files.length + 1}`;
      const bl = mapPt(corners?.bl ?? { x: at.x, y: at.y + size.y });
      const origin = new XYZ(bl.x, bl.y, 0);
      if (image.pdf) {
        const name = key + ".pdf";
        this.files.push({ name, page: image });
        if (!this.supportsPdf) {
          this.warnings.push(`Attach ${name} at (${bl.x}, ${bl.y}) on the layout at printed size. Choose AC1024 or AC1032 to link PDF pages automatically.`);
          continue;
        }
        const definition = new PdfUnderlayDefinition();
        definition.name = key;
        definition.file = name;
        definition.page = "1";
        this.dictionary(CadDictionary.acadPdfDefinitions).add(definition);
        const page = new PdfUnderlay(definition);
        page.insertPoint = origin;
        page.flags = UnderlayDisplayFlags.ShowUnderlay;
        this.drawing.add(space, page, this.drawing.layer("G-IMAG"));
        continue;
      }
      let def = uri && this.pictures.get(uri);
      if (!def) {
        const file = picture(uri);
        if (!file || !uri) {
          this.warnings.push(`Left out picture "${image.name}". Embed a PNG or JPEG in the model to include it in the ZIP.`);
          continue;
        }
        def = new ImageDefinition(key);
        def.fileName = key + (file.mime === "image/png" ? ".png" : ".jpg");
        def.size = new XY(file.widthPx, file.heightPx);
        def.defaultSize = new XY(1, 1);
        def.isLoaded = true;
        this.dictionary(CadDictionary.acadImageDict).add(def);
        this.pictures.set(uri, def);
        this.files.push({ name: def.fileName, data: file.data });
      }
      const tl = mapPt(corners?.tl ?? at);
      const tr = mapPt(corners?.tr ?? { x: at.x + size.x, y: at.y });
      const raster = new RasterImage(def);
      raster.insertPoint = origin;
      raster.size = def.size;
      const u = raster.uVector = new XYZ((tr.x - tl.x) / def.size.x, (tr.y - tl.y) / def.size.x, 0);
      const v = raster.vVector = new XYZ((tl.x - bl.x) / def.size.y, (tl.y - bl.y) / def.size.y, 0);
      raster.flags = ImageDisplayFlags.ShowImage | ImageDisplayFlags.ShowNotAlignedImage | ImageDisplayFlags.TransparencyIsOn;
      raster.fade = Math.round(100 * (1 - (image.opacity ?? 1)));
      raster.clipBoundaryVertices = [new XY(-0.5, -0.5), new XY(def.size.x - 0.5, def.size.y - 0.5)];
      if (image.clip?.[0]) {
        // A CAD clip uses pixel centres, with (0,0) at the lower left.
        const det = u.x * v.y - u.y * v.x;
        const pixel = (p: Vec2) => {
          const x = p.x - bl.x, y = p.y - bl.y;
          return new XY((x * v.y - y * v.x) / det - 0.5, (y * u.x - x * u.y) / det - 0.5);
        };
        raster.clipType = ClipType.Polygonal;
        raster.flags |= ImageDisplayFlags.UseClippingBoundary;
        raster.clippingState = true;
        raster.clipBoundaryVertices = [...image.clip, image.clip[0]].map(p => pixel(mapPt(p)));
      }
      if (image.grayscale) this.warnings.push(`${def.fileName} keeps the original picture's colors.`);
      this.drawing.add(space, raster, this.drawing.layer("G-IMAG"));
    }
    if (this.pictures.size) this.drawing.doc.updateImageReactors();
  }
}
