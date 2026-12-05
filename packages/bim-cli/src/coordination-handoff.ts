// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  buildSourceReconciliation, canonicalBytes, copyCoordinationSourceRef, payloadDigest, readSignatureEnvelope, reconciliationDifferences,
  sourceDecisionBytes, sourceDecisionContents, type ClarificationDecision, type ClarificationRound, type ClarificationStage,
  type CoordinationSource, type CoordinationSourceRef, type SignatureEnvelope, type SourceReconciliation,
} from "@permitzip/bim-kernel";
import {
  handoffApprovalBytes, nodeNoteFonts, prepareDisciplineHandoff, releaseDisciplineHandoff, resolveSetSheets,
  type HandoffFile, type HandoffManifest, type PreparedHandoff, type SheetApproval,
} from "@permitzip/bim-sheets";
import { list, LocalCoordinationTrust, obj, str } from "./coordination-local-signatures";
import { parseModelFile } from "./model-file";

export const COORDINATION_HANDOFF_USAGE = `
  handoff prepare <request.json> --out <new-review-dir>
  handoff inspect <review-dir | ledger.json> [--receipt <digest>] [--trust <roster.json>]
  handoff approve <review-dir> --receipt <digest> --trust <roster.json> --signer <id> --key <private.pem> --out <approval.json>
  handoff release <request.json> --review <review-dir> --receipt <digest> --trust <roster.json> --approval <approval.json> --out <new-package-dir>
  handoff decision-payload <ledger-request.json> --round <id> --decision <determination-id> --out <payload.json>
  handoff sign-decision <payload.json> --receipt <digest> --trust <roster.json> --signer <id> --key <private.pem> --out <signature.json>
  handoff ledger <ledger-request.json> [--trust <roster.json>] --out <ledger.json>`;

const APPROVAL = "mutiny-local-handoff-approval/v1";
const LEDGER = "mutiny-local-source-ledger/v1";
const SHA256 = /^sha256:[0-9a-f]{64}$/;
const decode = new TextDecoder("utf-8", { fatal: true });
const json = (bytes: Uint8Array): unknown => JSON.parse(decode.decode(bytes));
const readJson = async (path: string): Promise<unknown> => json(await readFile(path));
const check = (condition: unknown, words: string): void => { if (!condition) throw new Error(words); };
const plainDigest = (raw: unknown, what: string): string => {
  const digest = str(raw, what);
  check(SHA256.test(digest), "Use a complete SHA-256 digest beginning with sha256:.");
  return digest;
};

function parseRef(raw: unknown): CoordinationSourceRef {
  const r = obj(raw, "A source reference");
  if (r.page !== undefined && (typeof r.page !== "number" || !Number.isSafeInteger(r.page) || r.page < 1)) throw new Error("Name a source page with its positive page number.");
  return copyCoordinationSourceRef({ key: str(r.key, "the source id"), revision: str(r.revision, "the source revision"), digest: plainDigest(r.digest, "the source digest"),
    ...(r.page === undefined ? {} : { page: r.page }), ...(r.mark === undefined ? {} : { mark: str(r.mark, "the source mark") }) });
}

async function fileDigest(path: string): Promise<string> {
  check((await stat(path)).isFile(), "A source must be a readable local file.");
  const sha = createHash("sha256");
  for await (const chunk of createReadStream(path)) sha.update(chunk);
  return `sha256:${sha.digest("hex")}`;
}

async function readRequest(path: string) {
  const base = dirname(resolve(path));
  const raw = obj(await readJson(path), "The coordination request");
  const resolveSource = (rawPath: unknown) => resolve(base, str(rawPath, "the local file path"));
  const modelPath = resolveSource(raw.model);
  const model = parseModelFile(decode.decode(await readFile(modelPath)), modelPath);
  return { raw, model, resolveSource };
}

type LocalRequest = Awaited<ReturnType<typeof readRequest>>;

async function exactSources(request: LocalRequest, references: readonly CoordinationSourceRef[]): Promise<CoordinationSource[]> {
  const available = list(request.raw.sources, "local source files").map((entry) => obj(entry, "A local source"));
  const seen = new Map<string, CoordinationSource>();
  for (const ref of references) {
    const key = JSON.stringify([ref.key, ref.revision]);
    const known = seen.get(key);
    if (known) {
      check(known.digest === ref.digest, "The same source revision was pinned to different bytes.");
      continue;
    }
    const hits = available.filter((source) => source.key === ref.key && source.revision === ref.revision);
    const row = hits[0];
    if (hits.length !== 1 || !row || row.classification !== "coordination") throw new Error("A selected source is missing, ambiguous or restricted in the local inventory.");
    const digest = await fileDigest(request.resolveSource(row.file));
    check(digest === ref.digest, `Source ${ref.key} at ${ref.revision} no longer matches its pinned bytes. Review the current source before making a new package or ledger.`);
    seen.set(key, { key: ref.key, revision: ref.revision, digest, classification: "coordination",
      name: str(row.name, "the source name"), discipline: str(row.discipline, "the source discipline") });
  }
  return [...seen.values()];
}

async function handoffRequest(path: string) {
  const request = await readRequest(path);
  const { raw } = request;
  const selection = { packageName: str(raw.name, "the package"), targetDiscipline: str(raw.discipline, "the receiving discipline"),
    sheets: list(raw.sheets, "selected sheets").map((s) => str(s, "a sheet id or number")), references: list(raw.references, "exact source references").map(parseRef) };
  const sources = await exactSources(request, selection.references);
  // An optional operator-supplied export of the local checking context. No hosted approval log is consulted.
  const sheetApprovals = raw.sheetApprovals === undefined ? [] : list(raw.sheetApprovals, "the existing sheet approvals") as SheetApproval[];
  return { ...request, selection, sources, sheetApprovals };
}

function parseManifest(bytes: Uint8Array): HandoffManifest {
  const raw = obj(json(bytes), "The handoff manifest");
  check(raw.schema === "discipline-handoff/v1" && typeof raw.packageName === "string" && raw.packageName.length > 0 &&
    typeof raw.modelId === "string" && Number.isSafeInteger(raw.modelRevision) && typeof raw.targetDiscipline === "string", "Use a named local handoff preview.");
  plainDigest(raw.snapshotDigest, "the model snapshot digest");
  const sheets = list(raw.sheets, "the preview sheets");
  check(sheets.length > 0 && sheets.length <= 256, "The preview has an invalid number of sheets.");
  list(raw.sources, "the preview source references").forEach(parseRef);
  return raw as unknown as HandoffManifest;
}

async function loadPreview(dir: string, receipt?: string): Promise<PreparedHandoff> {
  const manifestBytes = await readFile(join(dir, "manifest.json"));
  const manifestDigest = payloadDigest(manifestBytes);
  if (receipt !== undefined) check(receipt === manifestDigest, "That isn't the receipt digest of this review directory.");
  const manifest = parseManifest(manifestBytes);
  const pdfs = [manifest.packagePdf, ...manifest.sheets.map((entry) => entry.pdf)];
  const reviewFiles: HandoffFile[] = [];
  for (const [i, pin] of pdfs.entries()) {
    const name = i === 0 ? "handoff.pdf" : `page-${i}.pdf`;
    check(pin?.name === name, "A review file name doesn't match this package.");
    const bytes = await readFile(join(dir, name));
    check(pin?.bytes === bytes.byteLength && pin.digest === payloadDigest(bytes), `The reviewed ${name} no longer matches its exact bytes.`);
    reviewFiles.push({ name, bytes });
  }
  return { manifest, manifestBytes, manifestDigest, reviewFiles, printNotes: [] };
}

async function newDirectory(dir: string, files: readonly HandoffFile[]): Promise<void> {
  await mkdir(dir, { mode: 0o700 });
  for (const f of files) await writeFile(join(dir, f.name), f.bytes, { flag: "wx", mode: 0o600 });
}

const newFile = (name: string, bytes: Uint8Array) => writeFile(name, bytes, { flag: "wx", mode: 0o600 });
const trustAt = async (path: string) => new LocalCoordinationTrust(await readJson(path));
function signatureOf(raw: unknown): SignatureEnvelope {
  const read = readSignatureEnvelope(raw);
  if (!read.ok) throw new Error("Give a readable local signature envelope.");
  const { v, alg, provider, keyId, signer, payloadDigest, signature } = read.value;
  // Only local Ed25519 evidence is archived. In particular, unbound envelope notes aren't part of this package.
  return { v, alg, provider, keyId, payloadDigest, signature, signer: { kind: signer.kind, subject: signer.subject,
    provider: signer.provider, ...(signer.displayName === undefined ? {} : { displayName: signer.displayName }),
    ...(signer.keyId === undefined ? {} : { keyId: signer.keyId }) } };
}

async function readApproval(path: string, receipt: string): Promise<SignatureEnvelope> {
  const approval = obj(await readJson(path), "The local approval");
  check(approval.schema === APPROVAL && approval.receipt === receipt, "The signature is not an approval of this receipt.");
  return signatureOf(approval.signature);
}

/** Verify the archived signed statements and derive the conflict flags again. This is not a live-file or model freshness check. */
async function checkPortableLedger(raw: Record<string, unknown>, trust: LocalCoordinationTrust) {
  const ledger = obj(raw.ledger, "The source reconciliation");
  const { digest: self, ...body } = ledger;
  check(ledger.schema === "source-reconciliation/v1" && self === payloadDigest(canonicalBytes(body)), "The reconciliation no longer matches its saved digest.");
  const expected = new Map<string, SignatureEnvelope>();
  const id = (round: string, determination: string, ref: CoordinationSourceRef) => payloadDigest(canonicalBytes([round, determination, ref]));
  for (const item of list(raw.proofs, "signed evidence")) {
    const proof = obj(item, "A signed source proof");
    const key = id(str(proof.roundId, "the proof's round"), str(proof.determinationId, "the proof's native decision"), parseRef(proof.source));
    check(!expected.has(key), "The ledger repeats a signed decision proof.");
    expected.set(key, signatureOf(proof.signature));
  }
  const modelId = str(ledger.modelId, "the ledger's model id");
  const counts = { valid: 0, invalid: 0, unverifiable: 0, not_signed: 0 };
  const rounds = list(ledger.rounds, "rounds") as SourceReconciliation["rounds"];
  for (const round of rounds) {
    for (const decision of round.decisions) {
      const { signature: saved, ...claim } = decision;
      const key = id(round.id, claim.determinationId, parseRef(claim.source));
      const proof = expected.get(key);
      expected.delete(key);
      const checked = proof ? await trust.identities.verifyEnvelope(proof, sourceDecisionBytes(modelId, round.id, round.question.id, claim)) : null;
      const status = checked?.status ?? "not_signed";
      check(status === saved, `The archived signature standing for ${claim.determinationId} no longer verifies with this roster.`);
      counts[status] += 1;
    }
    check(payloadDigest(canonicalBytes(round.differences)) === payloadDigest(canonicalBytes(reconciliationDifferences(round.decisions))),
      "The archived disagreements don't match the verified decision statements.");
  }
  check(expected.size === 0, "A signed proof does not match any archived decision and source.");
  return counts;
}

const stages = new Set(["filing", "query", "response", "revised_drawing"]);
async function ledgerRequest(path: string, readSignatures: boolean) {
  const request = await readRequest(path);
  const rounds: ClarificationRound[] = [];
  const references: CoordinationSourceRef[] = [];
  for (const item of list(request.raw.rounds, "clarification rounds")) {
    const r = obj(item, "A clarification round");
    const evidence = list(r.evidence, "round source evidence").map((item) => {
      const e = obj(item, "A round source");
      const stage = str(e.stage, "the clarification stage");
      check(stages.has(stage), "Use filing, query, response or revised_drawing as the clarification stage.");
      const ref = parseRef(e.ref);
      references.push(ref);
      return { stage: stage as ClarificationStage, ref };
    });
    const decisions: ClarificationDecision[] = [];
    for (const item of list(r.decisions ?? [], "reviewed native decisions")) {
      const d = obj(item, "A referenced decision");
      decisions.push({ determinationId: str(d.determinationId, "the native determination id"), source: parseRef(d.source),
        ...(readSignatures && d.signature !== undefined ? { signature: signatureOf(await readJson(request.resolveSource(d.signature))) } : {}) });
    }
    rounds.push({ id: str(r.id, "the round id"), questionId: str(r.questionId, "the native question id"), evidence, decisions });
  }
  return { ...request, rounds, sources: await exactSources(request, references) };
}

function options(args: readonly string[], allowed: readonly string[]): (name: string) => string {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const tok = args[i]!;
    if (tok === "--json" && !flags.has("json")) { flags.set("json", "yes"); continue; }
    const name = tok.replace(/^--/, ""), value = args[++i];
    if (!tok.startsWith("--") || !allowed.includes(name) || flags.has(name) || value === undefined || value.startsWith("--")) throw new Error(`Unknown, repeated or valueless option ${tok}.`);
    flags.set(name, value);
  }
  return (key) => flags.get(key) ?? "";
}

async function perform(args: readonly string[]): Promise<Record<string, unknown>> {
  const [action, path, ...flags] = args;
  if (!path || path.startsWith("--")) throw new Error("Name the local request, review or ledger first.");
  const usage: Readonly<Record<string, readonly string[]>> = {
    prepare: ["out"], inspect: ["receipt", "trust"], approve: ["receipt", "trust", "signer", "key", "out"],
    release: ["review", "receipt", "trust", "approval", "out"], "decision-payload": ["round", "decision", "out"],
    "sign-decision": ["receipt", "trust", "signer", "key", "out"], ledger: ["trust", "out"],
  };
  if (!action || !Object.hasOwn(usage, action)) throw new Error("Use handoff prepare, inspect, approve, release, decision-payload, sign-decision or ledger.");
  const opt = options(flags, usage[action]!);
  const required = (name: string) => str(opt(name), `--${name}`);
  const receipt = () => plainDigest(required("receipt"), "the reviewed receipt digest");
  const output = () => required("out");

  if (action === "prepare") {
    const r = await handoffRequest(path);
    const to = output();
    const prepared = await prepareDisciplineHandoff(r.model, { ...r.selection, sources: r.selection.references }, r.sources, r.sheetApprovals,
      { projectName: r.selection.packageName, renderer: "mutiny-local-handoff", noteFonts: nodeNoteFonts() });
    await newDirectory(to, [...prepared.reviewFiles, { name: "manifest.json", bytes: prepared.manifestBytes }]);
    return { status: "review", directory: to, receipt: prepared.manifestDigest, package: prepared.manifest.packageName,
      printNotes: prepared.printNotes, files: prepared.reviewFiles.map((f) => f.name), next: "Open the PDF and inspect the manifest before approving its exact receipt." };
  }
  if (action === "inspect") {
    const wanted = opt("receipt") ? receipt() : undefined;
    const trust = opt("trust") ? await trustAt(required("trust")) : undefined;
    check(!trust || wanted, "Enter the original receipt digest from a trusted copy before verifying the archived signatures.");
    if ((await stat(path)).isDirectory()) {
      const prepared = await loadPreview(path, wanted);
      if (!trust) return { status: "review_bytes_match", receipt: prepared.manifestDigest, manifest: prepared.manifest, approval: "not_checked" };
      const signature = await readApproval(join(path, "approval.json"), prepared.manifestDigest);
      const checked = await trust.identities.verifyEnvelope(signature, handoffApprovalBytes(prepared.manifest, prepared.manifestDigest));
      if (checked.status !== "valid" || !trust.canApprove(checked.signer, prepared.manifest.targetDiscipline)) throw new Error("The archived approval does not verify for this receipt and receiving discipline.");
      return { status: "archived_approval_verified", receipt: prepared.manifestDigest, manifest: prepared.manifest, approval: "verified", signer: checked.signer,
        note: "Verified the archived files and approval against this local roster, not the current model or source files." };
    }
    const bytes = await readFile(path);
    const outer = obj(json(bytes), "The portable ledger");
    check(outer.schema === LEDGER, "Inspect a handoff directory or a portable source ledger JSON file.");
    const { digest: self, ...body } = outer;
    check(self === payloadDigest(canonicalBytes(body)), "The ledger contents no longer match their digest.");
    if (wanted) check(self === wanted, "That isn't the receipt digest of this ledger.");
    if (trust) return { status: "archived_ledger_evidence_verified", receipt: self, ledger: outer.ledger, proofs: outer.proofs,
      signatureChecks: await checkPortableLedger(outer, trust), note: "Checked the archived claims and conflicts against this roster, not the current model or source files." };
    return { status: "ledger_bytes_match", receipt: self, ledger: outer.ledger, proofs: outer.proofs, note: "This checks the portable ledger contents. Rerun ledger against the model, files and reviewed key roster to independently verify the signatures." };
  }
  if (action === "approve") {
    const prepared = await loadPreview(path, receipt());
    const trust = await trustAt(required("trust"));
    const sig = trust.sign(required("signer"), await readFile(required("key")),
      handoffApprovalBytes(prepared.manifest, prepared.manifestDigest), prepared.manifest.targetDiscipline);
    await newFile(output(), canonicalBytes({ schema: APPROVAL, receipt: prepared.manifestDigest, signature: sig }));
    return { status: "signed_locally", receipt: prepared.manifestDigest, approval: output(), next: "Release reads the model and source bytes again before writing any package files." };
  }
  if (action === "release") {
    const approvedDigest = receipt();
    const prepared = await loadPreview(required("review"), approvedDigest);
    const r = await handoffRequest(path);
    const to = output();
    const signature = await readApproval(required("approval"), approvedDigest);
    const trust = await trustAt(required("trust"));
    const currentSheets = resolveSetSheets(r.model, r.selection.sheets);
    check(r.selection.packageName === prepared.manifest.packageName && r.selection.targetDiscipline === prepared.manifest.targetDiscipline,
      "The named package or receiving discipline changed after the review.");
    check(r.selection.sheets.length > 0 && currentSheets.missing.length === 0 &&
      JSON.stringify(currentSheets.sheets.map((sheet) => sheet.id)) === JSON.stringify(prepared.manifest.sheets.map((sheet) => sheet.id)) &&
      JSON.stringify(r.selection.references.map(copyCoordinationSourceRef)) === JSON.stringify(prepared.manifest.sources.map(copyCoordinationSourceRef)),
      "The sheet or source selection changed after the review.");
    const files = await releaseDisciplineHandoff(prepared, { model: r.model, sources: r.sources, sheetApprovals: r.sheetApprovals }, {
      signature, identities: trust.identities, canApprove: (signer, manifest) => trust.canApprove(signer, manifest.targetDiscipline),
    });
    await newDirectory(to, [...files, { name: "approval.json", bytes: canonicalBytes({ schema: APPROVAL, receipt: approvedDigest, signature }) }]);
    return { status: "saved_locally", directory: to, receipt: approvedDigest, package: prepared.manifest.packageName,
      files: [...files.map((f) => f.name), "approval.json"] };
  }
  if (action === "decision-payload") {
    const r = await ledgerRequest(path, false);
    const ledger = await buildSourceReconciliation(r.model, r.rounds, r.sources);
    const round = r.rounds.find((r) => r.id === required("round"));
    const decisions = round?.decisions.filter((d) => d.determinationId === required("decision")) ?? [];
    if (!round || decisions.length !== 1) throw new Error("Select one determination in the exact clarification round to review.");
    const bytes = sourceDecisionBytes(r.model.modelId, round.id, round.questionId, sourceDecisionContents(r.model, decisions[0]!));
    await newFile(output(), bytes);
    return { status: "review", receipt: payloadDigest(bytes), payload: output(), modelRevision: ledger.modelRevision };
  }
  if (action === "sign-decision") {
    const digest = receipt();
    const bytes = await readFile(path);
    const payload = obj(json(bytes), "The decision payload");
    check(payload.kind === "source-decision/v1" && payloadDigest(bytes) === digest, "Open the exact decision payload and enter its receipt digest.");
    const trust = await trustAt(required("trust"));
    const signature = trust.sign(required("signer"), await readFile(required("key")), bytes);
    await newFile(output(), canonicalBytes(signature));
    return { status: "signed_locally", receipt: digest, signature: output() };
  }

  const r = await ledgerRequest(path, true);
  const trust = opt("trust") ? await trustAt(required("trust")) : undefined;
  const reconciliation: SourceReconciliation = await buildSourceReconciliation(r.model, r.rounds, r.sources, trust?.identities);
  const proofs = r.rounds.flatMap((round) => round.decisions.flatMap((d) => d.signature ? [{ roundId: round.id,
    determinationId: d.determinationId, source: d.source, signature: d.signature }] : []));
  const ledger = { schema: LEDGER, ledger: reconciliation, proofs };
  const digest = payloadDigest(canonicalBytes(ledger));
  await newFile(output(), canonicalBytes({ ...ledger, digest }));
  return { status: "ledger_saved_locally", file: output(), receipt: digest, rounds: reconciliation.rounds.length,
    signedConflicts: reconciliation.rounds.reduce((n, r) => n + r.differences.filter((d) => d.status === "signed_conflict").length, 0) };
}

export async function runCoordinationHandoff(args: readonly string[], io: { stdout(text: string): void; stderr(text: string): void } = {
  stdout: (text) => { process.stdout.write(text); }, stderr: (text) => { process.stderr.write(text); },
}): Promise<number> {
  if (!args.length || args[0] === "help" || args[0] === "--help" || args[0] === "-h") {
    io.stdout(`${COORDINATION_HANDOFF_USAGE}\n`);
    return 0;
  }
  try {
    io.stdout(`${JSON.stringify(await perform(args), null, 2)}\n`);
    return 0;
  } catch (error) {
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
