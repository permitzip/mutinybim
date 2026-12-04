/** A deliberately small PDF.js adapter for straight, stroked page vectors. */
type Matrix = readonly [number, number, number, number, number, number];
type Point = readonly [number, number];
type Segment = readonly [number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_OPERATORS = 100_000;
const MAX_SEGMENTS = 20_000;

function matrix(value: readonly unknown[]): Matrix {
  if (value.length !== 6 || !value.every((n) => typeof n === "number" && Number.isFinite(n))) throw new Error("PDF contains an invalid vector transform.");
  return value as Matrix;
}

function compose([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix {
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

function map([a, b, c, d, e, f]: Matrix, x: number, y: number): Point {
  return [a * x + c * y + e, b * x + d * y + f];
}

function appendStraightPath(data: Float32Array, frame: Matrix, width: number, height: number, segments: Segment[], close: boolean) {
  // PDF.js pinned DrawOPS: move 0, line 1, cubic 2, quadratic 3, close 4.
  // Curves are not approximated by a chord. Skip a whole such path.
  let first: Point | undefined, last: Point | undefined;
  const pending: Segment[] = [];
  const inside = ([x, y]: Point) => x >= -1e-6 && x <= width + 1e-6 && y >= -1e-6 && y <= height + 1e-6;
  const add = (a: Point, b: Point) => {
    if (!inside(a) || !inside(b) || (a[0] === b[0] && a[1] === b[1])) return;
    pending.push([a[0], a[1], b[0], b[1]]);
    if (pending.length + segments.length > MAX_SEGMENTS) throw new Error("PDF has too many supported line segments for drawing intake.");
  };
  for (let i = 0; i < data.length;) {
    const op = data[i++];
    if (op === 0 || op === 1) {
      const x = data[i++], y = data[i++];
      if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) return;
      const point = map(frame, x, y);
      if (op === 0) first = point;
      else if (last) add(last, point);
      else return;
      last = point;
    } else if (op === 4 && first && last) {
      add(last, first);
      last = first;
    } else return;
  }
  if (close && first && last) add(last, first);
  segments.push(...pending);
}

/** Use this as drawing intake's `readPdfPage` on the exact bytes being pinned. */
export async function readStraightPdfPage(bytes: Uint8Array, page: number): Promise<readonly Segment[]> {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES || !Number.isInteger(page) || page < 1) throw new Error("Choose a PDF page within the drawing intake limits.");
  const globals = globalThis as typeof globalThis & { pdfjsWorker?: unknown };
  if (!globals.pdfjsWorker) {
    // @ts-expect-error The pinned legacy worker does not ship a declaration file.
    globals.pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  }
  const { getDocument, OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const load = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, stopAtErrors: true });
  try {
    const document = await load.promise;
    if (page > document.numPages) throw new Error(`The PDF has no page ${page}.`);
    const sheet = await document.getPage(page);
    const viewport = sheet.getViewport({ scale: 1, dontFlip: true });
    const program = await sheet.getOperatorList();
    if (program.fnArray.length > MAX_OPERATORS) throw new Error("This PDF page is above the drawing intake operator limit.");
    const pageFrame = matrix(viewport.transform);
    let state: { transform: Matrix; unsupported: boolean } = { transform: IDENTITY, unsupported: false };
    const stack: (typeof state)[] = [];
    const segments: Segment[] = [];
    for (const [i, op] of program.fnArray.entries()) {
      // Operator argument slots are heterogeneous PDF.js data; only explicitly read supported shapes.
      const args: readonly unknown[] = program.argsArray[i] ?? [];
      if (op === OPS.save || op === OPS.paintFormXObjectBegin) {
        stack.push(state);
        if (op === OPS.paintFormXObjectBegin) state = { ...state, unsupported: true };
      } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) {
        state = stack.pop() ?? { transform: IDENTITY, unsupported: true };
      } else if (op === OPS.transform) {
        if (!state.unsupported) state = { ...state, transform: compose(state.transform, matrix(args)) };
      } else if (op === OPS.clip || op === OPS.eoClip) {
        state = { ...state, unsupported: true };
      } else if (op === OPS.constructPath && !state.unsupported) {
        const [paint, operands] = args;
        const coordinates: unknown = Array.isArray(operands) ? operands[0] : undefined;
        if ((paint === OPS.stroke || paint === OPS.closeStroke) && coordinates instanceof Float32Array) {
          appendStraightPath(coordinates, compose(pageFrame, state.transform), viewport.width, viewport.height, segments, paint === OPS.closeStroke);
        }
      }
    }
    return segments;
  } finally {
    await load.destroy();
  }
}
