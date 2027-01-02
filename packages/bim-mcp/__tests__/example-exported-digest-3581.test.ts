/**
 * @jest-environment node
 *
 * The example runner reads each `exported_files[]` entry's digest the way every
 * export record is read (#3581, step 2): `digest` first, legacy `sha256` only
 * when `digest` is absent. An entry with no readable digest, or with two
 * SHA-256 digests that disagree, is refused where the answer comes in.
 */
import { createHash } from "node:crypto";
import { exportedFilesSchema } from "../src/examples";

const bytes = Buffer.from("ISO-10303-21;\nEND-ISO-10303-21;\n");
const other = Buffer.from("another file\n");
const hex = (alg: string, data: Uint8Array) => createHash(alg).update(data).digest("hex");
const sha384 = `sha384:${hex("sha384", bytes)}`;
const sha256 = hex("sha256", bytes);
const entry = (record: Record<string, unknown>) => ({ label: "IFC", target: "ifc", file_name: "studio.ifc", mime: "application/x-step", size_bytes: bytes.byteLength, ...record });

describe("exported_files digests", () => {
  test.each([
    ["only digest (a record after step 3)", { digest: sha384 }, sha384, undefined],
    ["only sha256 (an older record)", { sha256 }, `sha256:${sha256}`, sha256],
    ["both (a transition record)", { digest: sha384, sha256 }, sha384, sha256],
    // Without the bytes a sha384 digest can't be compared with a sha256 one: digest is the answer, as step 1 reads it.
    ["a sha384 digest beside an unrelated sha256", { digest: sha384, sha256: hex("sha256", other) }, sha384, hex("sha256", other)],
  ])("%s reads as its digest", (_name, record, digest, legacy) => {
    const [file] = exportedFilesSchema.parse([entry(record)]);
    expect(file).toEqual({
      label: "IFC", target: "ifc", fileName: "studio.ifc", mime: "application/x-step", sizeBytes: bytes.byteLength, digest,
      ...(legacy ? { sha256: legacy } : {}),
    });
  });

  test.each([
    ["two sha256 digests that disagree", { digest: `sha256:${sha256}`, sha256: hex("sha256", other) }, "names two different SHA-256 digests"],
    ["no digest at all", {}, "has no digest"],
    ["a malformed digest beside a good sha256", { digest: "sha384:abc", sha256 }, "Invalid"],
    ["a refused algorithm", { digest: `sha1:${hex("sha1", bytes)}` }, "Invalid"],
    ["a sha256 that isn't one", { sha256: "not-a-hash" }, "Invalid"],
  ])("%s is refused", (_name, record, message) => {
    const parsed = exportedFilesSchema.safeParse([entry(record)]);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((i) => i.message).join(" ")).toContain(message);
  });
});
