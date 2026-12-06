// SPDX-License-Identifier: Apache-2.0
import { audienceRuleSchema, audienceSchema, canonicalBytes, payloadDigest } from "@permitzip/bim-kernel";
import { drawings } from "@permitzip/bim-mcp-packs";
import { z } from "zod";
import type { MutinyIo } from "./cli";

const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/);
const manifestSchema = z.object({
  schema: z.literal("frozen-discipline-handoff/v1"),
  audience: audienceSchema,
  disciplines: z.array(z.object({
    id,
    reviewedPreflightDigest: digest,
    pdfs: z.array(z.object({ id, sha256: digest }).strict()).min(1).max(24),
  }).strict()).min(2).max(24),
}).strict();
export type FrozenDisciplineHandoff = z.infer<typeof manifestSchema>;

const rulesSchema = z.array(audienceRuleSchema).max(100);
const decode = new TextDecoder("utf-8", { fatal: true });

export class FrozenHandoffError extends Error {}

function readJson<T>(schema: z.ZodType<T>, bytes: Uint8Array, description: string): T {
  try {
    return schema.parse(JSON.parse(decode.decode(bytes)));
  } catch {
    throw new FrozenHandoffError(`The selected ${description} has an unreadable or unsupported shape.`);
  }
}

/**
 * Replay exact audience receipts for several separately reviewed disciplines.
 * The expected manifest hash is supplied by the caller, not taken from the
 * manifest. The PDF inputs are explicit and immutable during this review.
 */
export async function verifyFrozenDisciplineHandoff(
  manifestBytes: Uint8Array,
  approvedManifestDigest: string,
  ruleBytes: Uint8Array,
  readPdf: (id: string) => Promise<Uint8Array | null>,
  providedIds: readonly string[],
) {
  if (!digest.safeParse(approvedManifestDigest).success || payloadDigest(manifestBytes) !== approvedManifestDigest) {
    throw new FrozenHandoffError("The manifest bytes do not match the reviewed handoff digest.");
  }
  const manifest = readJson(manifestSchema, manifestBytes, "handoff manifest");
  const rules = readJson(rulesSchema, ruleBytes, "audience rules file");
  const disciplines = manifest.disciplines.map((row) => row.id.toLowerCase());
  const pdfIds = manifest.disciplines.flatMap((row) => row.pdfs.map((file) => file.id));
  if (new Set(disciplines).size !== disciplines.length || new Set(pdfIds.map((name) => name.toLowerCase())).size !== pdfIds.length) {
    throw new FrozenHandoffError("Discipline and PDF IDs must each be unique in the frozen handoff.");
  }
  const selectedIds = new Set(providedIds);
  if (selectedIds.size !== providedIds.length || selectedIds.size !== pdfIds.length || pdfIds.some((name) => !selectedIds.has(name))) {
    throw new FrozenHandoffError("Supply exactly the PDF IDs in the frozen handoff. No extra or missing files are accepted.");
  }

  const verified = [];
  for (const row of manifest.disciplines) {
    const files = await Promise.all(row.pdfs.map(async ({ id: fileId, sha256 }) => {
      const source = await readPdf(fileId);
      if (!source || payloadDigest(source) !== sha256) throw new FrozenHandoffError(`Discipline "${row.id}" PDF "${fileId}" is missing or differs from the frozen source.`);
      return { id: fileId, kind: "pdf" as const, sha256, bytes: source };
    }));
    const preflight = await drawings.preflightAudiencePackage({ audience: manifest.audience, rules, files });
    if (preflight.status !== "reviewable") {
      const first = preflight.findings[0]!;
      throw new FrozenHandoffError(`Discipline "${row.id}" no longer passes audience review. PDF "${first.artifactId}" has a ${first.code} finding.`);
    }
    if (preflight.digest !== row.reviewedPreflightDigest) {
      throw new FrozenHandoffError(`Discipline "${row.id}" no longer matches its reviewed audience, policy or exact PDF inventory.`);
    }
    verified.push({ id: row.id, reviewedPreflightDigest: preflight.digest, pdfs: row.pdfs });
  }
  const result = {
    schema: "verified-discipline-handoff/v1" as const,
    status: "verified_not_delivered" as const,
    scope: "reviewed_exact_bytes_and_supported_pdf_surfaces" as const,
    manifestDigest: approvedManifestDigest,
    audience: manifest.audience,
    disciplines: verified,
  };
  return { ...result, digest: payloadDigest(canonicalBytes(result)) };
}

export async function reviewHandoffFiles(
  io: Pick<MutinyIo, "readFileIfExists">,
  manifest: string,
  approval: string,
  rules: string,
  supplied: readonly string[],
) {
  const ids = [], paths = new Map<string, string>();
  for (let i = 0; i < supplied.length; i += 2) {
    const fileId = supplied[i]!, path = supplied[i + 1];
    if (!id.safeParse(fileId).success || !path || paths.has(fileId)) throw new FrozenHandoffError("Give each selected PDF as one distinct artifact ID followed by its file.");
    ids.push(fileId);
    paths.set(fileId, path);
  }
  const [manifestBytes, ruleBytes] = await Promise.all([io.readFileIfExists(manifest), io.readFileIfExists(rules)]);
  if (!manifestBytes || !ruleBytes) throw new FrozenHandoffError("The selected handoff manifest or audience rules file is missing.");
  return verifyFrozenDisciplineHandoff(manifestBytes, approval, ruleBytes, (fileId) => io.readFileIfExists(paths.get(fileId)!), ids);
}
