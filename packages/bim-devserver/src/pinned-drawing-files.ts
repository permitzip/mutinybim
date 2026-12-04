import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

const MAX_DRAWING_BYTES = 16 * 1024 * 1024;
const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;
const MAX_SETUP_BYTES = 256 * 1024;
const DRAWING_ID = /^drawing:([a-f0-9]{64})$/;
const SETUP_ID = /^drawing-setup:([a-f0-9]{64})$/;

interface DrawingPin {
  readonly id: string;
  readonly source: { readonly digest: string; readonly byteLength: number };
}

interface DrawingReferenceBytes {
  readonly path: string;
  readonly digest: string;
  readonly original: Uint8Array;
}

interface SetupPin { readonly id: string; readonly receiptId: string }
const digestOf = (bytes: Uint8Array): string => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const errorCode = (error: unknown): unknown => typeof error === "object" && error !== null && "code" in error ? error.code : undefined;

function identity(value: string, pattern: RegExp): string {
  const suffix = pattern.exec(value)?.[1];
  if (!suffix) throw new Error("An exact pinned drawing or setup ID is required.");
  return suffix;
}

function original(encoded: unknown, digest: unknown): Uint8Array {
  if (typeof encoded !== "string" || encoded.length > Math.ceil(MAX_DRAWING_BYTES / 3) * 4 || typeof digest !== "string") throw new Error("The stored original drawing is missing or above the intake limit.");
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length === 0 || bytes.length > MAX_DRAWING_BYTES || digestOf(bytes) !== digest) throw new Error("The stored original bytes do not match their digest.");
  return bytes;
}

async function boundedRead(file: string, max: number): Promise<string> {
  const info = await stat(file);
  if (!info.isFile() || info.size === 0 || info.size > max) throw new Error("The stored drawing artifact is incomplete or above its limit.");
  return readFile(file, "utf8");
}

/** Local, opt-in adapter. The caller supplies an already-authorized workspace directory and bytes. */
export function openPinnedDrawingFiles(directory: string) {
  const root = path.resolve(directory);
  const drawingPath = (id: string) => path.join(root, `drawing-${identity(id, DRAWING_ID)}.json`);
  const setupPath = (id: string) => path.join(root, `setup-${identity(id, SETUP_ID)}.json`);

  async function save(file: string, row: object, max: number): Promise<void> {
    const body = JSON.stringify(row);
    if (Buffer.byteLength(body) > max) throw new Error("The pinned drawing artifact is above its storage limit.");
    await mkdir(root, { recursive: true });
    const staged = path.join(root, `.drawing-${randomUUID()}.tmp`);
    await writeFile(staged, body, { flag: "wx", mode: 0o600 });
    try {
      // Link a complete file into the immutable name without overwriting an existing artifact.
      await link(staged, file);
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
      if (await boundedRead(file, max) !== body) throw new Error("A different artifact is already stored under this pinned identity.");
    } finally {
      await unlink(staged);
    }
  }

  return {
    async savePinnedDrawing(receipt: DrawingPin, bytes: Uint8Array, references: readonly DrawingReferenceBytes[]): Promise<void> {
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_DRAWING_BYTES || bytes.byteLength !== receipt.source.byteLength || digestOf(bytes) !== receipt.source.digest) {
        throw new Error("Original bytes do not match the drawing receipt.");
      }
      let totalReferenceBytes = 0;
      const saved = references.map((reference) => {
        totalReferenceBytes += reference.original.byteLength;
        if (reference.original.byteLength === 0 || totalReferenceBytes > MAX_DRAWING_BYTES || digestOf(reference.original) !== reference.digest) {
          throw new Error("Referenced drawing bytes do not match their receipt or exceed the intake limit.");
        }
        return { path: reference.path, digest: reference.digest, bytes: Buffer.from(reference.original).toString("base64") };
      });
      await save(drawingPath(receipt.id), { receipt, bytes: Buffer.from(bytes).toString("base64"), references: saved }, MAX_ARTIFACT_BYTES);
    },
    async loadPinnedDrawing(id: string): Promise<{ receipt: unknown; bytes: Uint8Array; references: readonly DrawingReferenceBytes[] }> {
      const row = JSON.parse(await boundedRead(drawingPath(id), MAX_ARTIFACT_BYTES)) as {
        receipt: DrawingPin; bytes: unknown; references: { path: string; digest: string; bytes: unknown }[];
      };
      if (row.receipt?.id !== id) throw new Error("The stored drawing receipt does not match the requested ID.");
      const bytes = original(row.bytes, row.receipt.source?.digest);
      if (bytes.byteLength !== row.receipt.source.byteLength) throw new Error("The stored drawing length does not match its receipt.");
      let totalReferenceBytes = 0;
      const references = row.references.map(({ path: refPath, digest, bytes: encoded }) => {
        const content = original(encoded, digest);
        totalReferenceBytes += content.byteLength;
        if (totalReferenceBytes > MAX_DRAWING_BYTES) throw new Error("The stored references exceed the drawing intake limit.");
        return { path: refPath, digest, original: content };
      });
      return { receipt: row.receipt, bytes, references };
    },
    async saveCoordinates(setup: SetupPin): Promise<void> {
      // Coordinate sidecars only point at an already persisted drawing in this directory.
      const info = await stat(drawingPath(setup.receiptId));
      if (!info.isFile()) throw new Error("Save the exact drawing before saving its coordinate setup.");
      await save(setupPath(setup.id), setup, MAX_SETUP_BYTES);
    },
    async loadCoordinates(id: string): Promise<unknown> {
      const row = JSON.parse(await boundedRead(setupPath(id), MAX_SETUP_BYTES)) as SetupPin;
      if (row?.id !== id) throw new Error("The stored coordinate setup does not match the requested ID.");
      return row;
    },
  };
}
