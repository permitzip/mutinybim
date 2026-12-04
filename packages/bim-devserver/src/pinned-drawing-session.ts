import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  acceptDrawingCoordinates, asElementId, calibrateTwoPoints, canonicalJson, drawingReceiptMatches, drawingSiteAlignment, intakeDrawing, PINNED_DRAWING_PROVIDER, planAlignedDrawingUnderlay,
  restoreDrawingCoordinates, reviewDrawingCoordinates, sharedToModel, siteOf, underlaysOnLevel, type DrawingCoordinateSetup,
  type DrawingIntakeReceipt, type DrawingSourceInput, type ModelState, type SharedCoordinates, type SitePoint,
} from "@permitzip/bim-kernel";
import type { Sequencer } from "@permitzip/bim-sync";
import { openPinnedDrawingFiles } from "./pinned-drawing-files";
import { readStraightPdfPage } from "./pinned-drawing-pdf";

const ROUTE = "/api/bim/pinned-drawings/";
const MAX_SOURCE = 16 * 1024 * 1024;
const MAX_UPLOAD = 3 * MAX_SOURCE + 2 * 1024 * 1024;
const MAX_PENDING = 24;
const REVIEW_MS = 15 * 60 * 1000;
type PointPair = { readonly expected: SharedCoordinates; readonly dxf: SitePoint; readonly pdf: SitePoint };
type CheckedDrawing = { readonly receipt: DrawingIntakeReceipt; readonly setup: DrawingCoordinateSetup };
type CommitAnswer = { readonly revision: number; readonly underlayIds: readonly string[] };
type Review = { readonly modelId: string; readonly revision: number; readonly expires: number; readonly checked: readonly CheckedDrawing[]; result?: Promise<CommitAnswer> };

function value(form: FormData, key: string): string {
  const raw = form.get(key);
  if (typeof raw !== "string" || !raw.trim()) throw new Error(`Fill in ${key} before reviewing.`);
  return raw.trim();
}

function number(raw: string): number {
  if (!raw.trim() || !Number.isFinite(Number(raw))) throw new Error("Control coordinates and scales must be numbers.");
  return Number(raw);
}

function controls(raw: string): readonly PointPair[] {
  const lines = raw.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2 || lines.length > 20) throw new Error("Enter between 2 and 20 corresponding control points.");
  return lines.map((line) => {
    const fields = line.split(",");
    if (fields.length !== 8) throw new Error("Each control row needs eight comma-separated coordinates.");
    const [x, y, z, px, py, eastWest, northSouth, elevation] = fields.map(number) as [number, number, number, number, number, number, number, number];
    return { dxf: { x, y, z }, pdf: { x: px, y: py, z: 0 }, expected: { eastWest, northSouth, elevation } };
  });
}

async function file(form: FormData, key: "dxf" | "pdf"): Promise<{ readonly name: string; readonly bytes: Uint8Array }> {
  const raw = form.get(key);
  if (typeof raw !== "object" || !raw || !raw.name.toLowerCase().endsWith(`.${key}`) || raw.size === 0 || raw.size > MAX_SOURCE) {
    throw new Error(`Choose the matching ${key.toUpperCase()} file (up to 16 MiB).`);
  }
  return { name: raw.name, bytes: new Uint8Array(await raw.arrayBuffer()) };
}

async function explicitReferences(form: FormData) {
  const uploaded = form.getAll("xref").filter((entry) => typeof entry === "object" && entry.size > 0);
  const raw = form.get("xref paths");
  if (raw !== null && typeof raw !== "string") throw new Error("Enter the declared paths for any supplied DXF references.");
  const paths = (raw ?? "").split(/\r?\n/).map((part) => part.trim()).filter(Boolean);
  if (uploaded.length > 200 || (paths.length > 0 && paths.length !== uploaded.length)) throw new Error("Enter one declared path per selected reference, in file order.");
  let total = 0;
  const records = [];
  for (const [i, entry] of uploaded.entries()) {
    if (typeof entry !== "object" || !(entry.size > 0) || (total += entry.size) > MAX_SOURCE) throw new Error("The referenced files together must fit within 16 MiB.");
    records.push({ path: paths[i] ?? entry.name, bytes: new Uint8Array(await entry.arrayBuffer()) });
  }
  return records;
}

function setupFor(head: ModelState, receipt: DrawingIntakeReceipt, points: readonly PointPair[], form: FormData): DrawingCoordinateSetup {
  const format = receipt.source.format;
  const first = points[0]!, second = points[1]!;
  const frame = siteOf(head);
  const site = drawingSiteAlignment(frame, frame.crs?.verticalDatum ?? value(form, "vertical datum"));
  const a = first[format], b = second[format], ma = sharedToModel(frame, first.expected), mb = sharedToModel(frame, second.expected);
  const levelId = value(form, "level");
  if (head.elements[levelId]?.kind !== "level") throw new Error("Open a plan with a level before placing the drawings.");
  return {
    frame: { modelId: head.modelId, levelId }, site, sourceOrigin: a, modelOriginMm: ma,
    rotationDeg: (Math.atan2(mb.y - ma.y, mb.x - ma.x) - Math.atan2(b.y - a.y, b.x - a.x)) * 180 / Math.PI,
    sourceUnit: receipt.source.units ?? "mm", ...(format === "pdf" ? { realPerPaper: number(value(form, "PDF scale")) } : {}),
    tolerance: { value: number(value(form, "tolerance")), unit: "mm" },
    controlPoints: points.map((pair, i) => ({ id: `Control ${i + 1}`, source: pair[format], expectedSharedMm: pair.expected })),
  };
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > max) { req.resume(); throw new Error("The local drawing request exceeds its size limit."); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function receiptFrom(value: unknown): DrawingIntakeReceipt {
  if (!value || typeof value !== "object" || !drawingReceiptMatches(value as DrawingIntakeReceipt)) throw new Error("The stored drawing receipt no longer matches its pinned identity.");
  return value as DrawingIntakeReceipt;
}

/** Local standalone editor only. The caller does not mount this on any hosted server. */
export function localPinnedDrawingSession(directory: string, open: (id: string) => Promise<Pick<Sequencer, "head" | "submit"> | null>) {
  const store = openPinnedDrawingFiles(directory);
  const pending = new Map<string, Review>();

  async function review(req: IncomingMessage) {
    const type = req.headers["content-type"] ?? "";
    if (!type.startsWith("multipart/form-data;")) throw new Error("Select both drawings in the local editor before reviewing.");
    const form = await new Response(new Uint8Array(await readBody(req, MAX_UPLOAD)), { headers: { "content-type": type } }).formData();
    const model = await open(value(form, "model"));
    if (!model) throw new Error("The selected local model is not available.");
    const head = await model.head();
    const key = value(form, "document"), revision = value(form, "revision"), discipline = value(form, "discipline"), pairs = controls(value(form, "controls"));
    const page = number(value(form, "PDF page"));
    const references = await explicitReferences(form);
    const checked: CheckedDrawing[] = [];
    for (const format of ["dxf", "pdf"] as const) {
      const { name, bytes } = await file(form, format);
      const source: DrawingSourceInput = { key, revision, discipline, name, format, status: "reference" };
      const receipt = await intakeDrawing({ source, bytes, ...(format === "pdf" ? { page, readPdfPage: readStraightPdfPage } : { references }) }, store);
      if (receipt.geometry !== "linework") throw new Error(`${name} has no supported straight linework to review.`);
      if (!receipt.source.units) throw new Error(`${name} does not declare supported drawing units. Set its DXF units and export again.`);
      checked.push({ receipt, setup: setupFor(head, receipt, pairs, form) });
    }
    const details = checked.map(({ receipt, setup }) => ({
      receiptId: receipt.id, source: receipt.source, layers: receipt.layers, references: receipt.references, warnings: receipt.warnings, alignment: reviewDrawingCoordinates(receipt, setup),
    }));
    if (details.some(({ alignment }) => !alignment.ok)) return { reviewId: null, details };
    const now = Date.now();
    for (const [id, existing] of pending) if (existing.expires < now) pending.delete(id);
    if (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value!);
    const reviewId = randomUUID();
    pending.set(reviewId, { modelId: head.modelId, revision: head.revision, expires: now + REVIEW_MS, checked });
    return { reviewId, details };
  }

  async function saveReview(item: Review) {
    const model = await open(item.modelId);
    const head = await model?.head();
    if (!model || !head || head.revision !== item.revision) throw new Error("The local model changed after review. Review the exact files and coordinates again.");
    const pins = [];
    for (const { receipt, setup } of item.checked) {
      const stored = await store.loadPinnedDrawing(receipt.id);
      const pinned = receiptFrom(stored.receipt);
      const accepted = acceptDrawingCoordinates(pinned, setup, "Local drawing reviewer");
      await store.saveCoordinates(accepted);
      pins.push({ pinned, accepted });
    }
    return { model, head, pins };
  }

  async function apply(reviewId: string, item: Review): Promise<CommitAnswer> {
    const { model, head, pins } = await saveReview(item);
    const commands = [], underlayIds: string[] = [];
    for (const { pinned, accepted } of pins) {
      const underlayId = `underlay-${reviewId}-${pinned.source.format}`;
      underlayIds.push(underlayId);
      const [place, calibrate] = planAlignedDrawingUnderlay(head, pinned, accepted, underlayId);
      commands.push({ ...place, opacityPct: pinned.source.format === "pdf" ? 55 : 30 }, calibrate);
    }
    const outcome = await model.submit({ idempotencyKey: `cad-review-${reviewId}`, baseRevision: head.revision,
      actor: { id: "local-drawing-reviewer", name: "Local drawing reviewer", kind: "human" },
      command: { type: "batch_edits", label: "Place reviewed drawing pair", commands },
    });
    if (outcome.status !== "committed") throw new Error("The model refused this drawing pair. Review it again before placing.");
    return { revision: outcome.revision, underlayIds };
  }

  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    if (!url.pathname.startsWith(ROUTE)) return false;
    const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "") && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (!loopback || (req.method === "POST" && req.headers.origin !== url.origin)) { json(res, 403, { error: "Open the local editor on this computer to review drawings." }); return true; }
    try {
      const action = url.pathname.slice(ROUTE.length);
      if (req.method === "POST" && action === "review") {
        json(res, 200, await review(req));
      } else if (req.method === "POST" && (action === "approve" || action === "save")) {
        const request: unknown = JSON.parse((await readBody(req, 2048)).toString("utf8"));
        const reviewId = request && typeof request === "object" && "reviewId" in request && typeof request.reviewId === "string" ? request.reviewId : "";
        if (!request || typeof request !== "object" || !("approved" in request) || request.approved !== true) throw new Error("Explicitly approve the reviewed drawing pair before placing it.");
        const item = pending.get(reviewId);
        if (!item || item.expires < Date.now()) throw new Error("This review is no longer available. Review the exact pair again.");
        if (action === "save") {
          const { head, pins } = await saveReview(item);
          json(res, 200, { revision: head.revision, placed: false, pins: pins.map(({ pinned, accepted }) => ({
            format: pinned.source.format, receiptId: pinned.id, coordinateSetupId: accepted.id,
          })) });
        } else {
          item.result ??= apply(reviewId, item);
          json(res, 200, await item.result);
        }
      } else if (req.method === "GET" && ["page", "image", "lines"].includes(action)) {
        const ref = url.searchParams.get("ref") ?? "", [id, setupId, extra] = ref.split("/");
        if (!id || !setupId || extra !== undefined) throw new Error("Open a placed, reviewed drawing to see its page.");
        const { receipt: saved } = await store.loadPinnedDrawing(id);
        const receipt = receiptFrom(saved);
        const accepted = restoreDrawingCoordinates(receipt, await store.loadCoordinates(setupId));
        const { modelId, levelId } = accepted.setup.frame;
        const head = await (await open(modelId))?.head();
        const placed = head && underlaysOnLevel(head.elements, asElementId(levelId)).find((el) => el.source.provider === PINNED_DRAWING_PROVIDER && el.source.ref === ref);
        if (!head || !placed?.calibration) throw new Error("Open a placed, reviewed drawing to see its page.");
        const [, planned] = planAlignedDrawingUnderlay(head, receipt, accepted, placed.id);
        const expected = planned.calibration.method === "two_points" ? calibrateTwoPoints(planned.calibration.a, planned.calibration.b, planned.calibration.distanceMm,
          { modelAt: planned.modelAt, rotationDeg: planned.rotationDeg }) : null;
        if (typeof expected === "string" || canonicalJson(placed.calibration) !== canonicalJson(expected)) throw new Error("The placed drawing no longer matches the reviewed alignment.");
        const points = receipt.features.flatMap(({ points }) => points);
        let minX = 0, minY = 0, maxX = 1, maxY = 1;
        for (const p of points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
        const width = maxX - minX, height = maxY - minY;
        const segments = receipt.features.flatMap(({ points, closed }) => points.flatMap((p, i) => {
          const end = points[i + 1] ?? (closed ? points[0] : undefined);
          return end ? [[p.x, p.y, end.x, end.y]] : [];
        }));
        const link = (part: string) => `${ROUTE}${part}?ref=${encodeURIComponent(ref)}`;
        if (action === "page") json(res, 200, { fileId: ref, name: receipt.source.name, format: receipt.source.format, page: receipt.source.page ?? 1,
          pageCount: receipt.source.page ?? 1, width, height, sourceBottomLeft: { x: minX, y: minY }, imageUrl: link("image"), lineworkUrl: link("lines") });
        else if (action === "lines") json(res, 200, { segments });
        else {
          const shapes = segments.map(([x, y, xx, yy]) => `M${x! - minX} ${maxY - y!} L${xx! - minX} ${maxY - yy!}`).join(" ");
          res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "private, no-store" });
          res.end(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><path d="${shapes}" fill="none" stroke="currentColor" stroke-width="${Math.max(width,height)/1000}"/></svg>`);
        }
      } else json(res, 404, { error: "No local drawing action at this address." });
    } catch (error) {
      json(res, 422, { error: error instanceof Error ? error.message : "The local drawing request was refused." });
    }
    return true;
  };
}
