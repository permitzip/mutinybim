// SPDX-License-Identifier: Apache-2.0
import {
  canonicalBytes, copyCoordinationSourceRef, exactCoordinationSource, issueHoldsForSheets, payloadDigest, sheetViewports,
  type CoordinationSource, type CoordinationSourceRef, type IdentityProviderRegistry, type ModelState, type Sheet, type SignatureEnvelope,
} from "@permitzip/bim-kernel";
import { reissueCheck, type SheetApproval } from "./reissue-check";
import { renderDrawingSet, resolveSetSheets, type RenderSetOptions } from "./set-issue";

export interface HandoffSelection {
  readonly packageName?: string;
  readonly targetDiscipline: string;
  readonly sheets: readonly string[];
  readonly sources: readonly CoordinationSourceRef[];
}

export interface HandoffFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

type FileRef = { readonly name: string; readonly bytes: number; readonly digest: string };
type SourceEntry = CoordinationSourceRef & { readonly discipline: string; readonly name: string };

export interface HandoffManifest {
  readonly schema: "discipline-handoff/v1";
  readonly packageName?: string;
  readonly modelId: string;
  readonly modelRevision: number;
  readonly snapshotDigest: string;
  readonly targetDiscipline: string;
  readonly sources: readonly SourceEntry[];
  readonly sheets: readonly { readonly id: string; readonly number: string; readonly title: string; readonly page: number; readonly pdf: FileRef }[];
  readonly packagePdf: FileRef;
  readonly exclusions: readonly ["internal notes", "commercial data", "full model snapshot", "unselected sources", "unissued source files"];
}

export interface PreparedHandoff {
  readonly manifest: HandoffManifest;
  readonly manifestBytes: Uint8Array;
  readonly manifestDigest: string;
  /** Show exactly these files to the reviewer. Nothing here is an issued or public artifact. */
  readonly reviewFiles: readonly HandoffFile[];
  readonly printNotes: readonly string[];
}

const exclusions = ["internal notes", "commercial data", "full model snapshot", "unselected sources", "unissued source files"] as const;
const fileRef = (f: HandoffFile): FileRef => ({ name: f.name, bytes: f.bytes.byteLength, digest: payloadDigest(f.bytes) });
const safeWord = (s: string) => typeof s === "string" && s.trim() === s && s.length > 0 && s.length <= 200 && !/\p{Cc}/u.test(s);
const snapshotDigest = (model: ModelState) => payloadDigest(canonicalBytes(model));

function signaturesPermit(model: ModelState, sheets: readonly Sheet[], currentApprovals: readonly SheetApproval[]): void {
  const held = issueHoldsForSheets(model, sheets.map((sheet) => sheet.id));
  if (held.message) throw new Error(held.message);
  const prior = reissueCheck(sheets, currentApprovals);
  if (!prior.ok) throw new Error(prior.words ?? "Recheck the approval on the selected sheet before preparing its handoff.");
}

function selectedSources(refs: readonly CoordinationSourceRef[], inventory: readonly CoordinationSource[]): SourceEntry[] {
  const byKey = new Map<string, CoordinationSource | null>();
  for (const source of inventory) byKey.set(source.key, byKey.has(source.key) ? null : source);
  const selected = new Set<string>();
  return refs.map((raw) => {
    const ref = copyCoordinationSourceRef(raw);
    const source = byKey.get(ref.key);
    if (!source || source.classification !== "coordination" || !exactCoordinationSource(source, ref) || !safeWord(source.discipline) || !safeWord(source.name)) {
      throw new Error("A selected source isn't available at the reviewed revision for this handoff. Select a current coordination source.");
    }
    const location = JSON.stringify(ref);
    if (selected.has(location)) throw new Error("Remove a repeated source reference from the handoff.");
    selected.add(location);
    return { ...ref, name: source.name, discipline: source.discipline };
  });
}

type PrintOptions = Pick<RenderSetOptions, "projectName" | "projectNumber" | "firmName" | "renderer" | "noteFonts" | "images" | "backgrounds">;

/** Prepare once from a saved snapshot, no writes. Never auto-select all sheets or expose the snapshot. */
export async function prepareDisciplineHandoff(
  model: ModelState,
  selection: HandoffSelection,
  currentSources: readonly CoordinationSource[],
  currentApprovals: readonly SheetApproval[],
  options: PrintOptions,
): Promise<PreparedHandoff> {
  const { packageName, targetDiscipline } = selection;
  if (!safeWord(targetDiscipline) || selection.sheets.length === 0 || selection.sheets.length > 256 ||
      selection.sources.length === 0 || selection.sources.length > 256 || (packageName !== undefined && !safeWord(packageName))) {
    throw new Error("Select a target discipline, sheets and exact coordination source references; give any package name as one line.");
  }
  const snap = canonicalBytes(model);
  const frozen = JSON.parse(new TextDecoder().decode(snap)) as ModelState;
  const { sheets, missing } = resolveSetSheets(frozen, selection.sheets);
  if (missing.length > 0) throw new Error("A selected sheet is missing or repeated. Pick exact sheets to hand off.");
  signaturesPermit(frozen, sheets, currentApprovals);
  const sources = selectedSources(selection.sources, currentSources);
  const snapshot = payloadDigest(snap);
  const { projectName, projectNumber, firmName, renderer, noteFonts, images, backgrounds } = options;
  const pinned = new Map(sources.map((source) => [source.key, source.digest]));
  for (const sheet of sheets) for (const { view } of sheetViewports(frozen, sheet)) {
    const linework = backgrounds?.[view.id] ?? [];
    const supplied = new Set(linework.map(({ plan }) => plan.id));
    for (const [id, display] of Object.entries(view.props?.references ?? {})) {
      if (display.visible && !supplied.has(id)) throw new Error(`Sheet ${sheet.number} has visible linked linework without a loaded background. Open it in a host that can draw the link before preparing the handoff.`);
    }
    for (const { plan } of linework) if (pinned.get(plan.id) !== `sha256:${plan.source.sha256}`) {
      throw new Error(`Sheet ${sheet.number} has linked linework that doesn't match a pinned source revision. Reload the exact selected source before preparing the handoff.`);
    }
  }
  const rendered = await renderDrawingSet(frozen, {
    projectName, projectNumber, firmName, renderer, noteFonts, images, backgrounds, sheets: sheets.map((sheet) => sheet.id),
    title: packageName ?? `${targetDiscipline} coordination handoff`, snapshotSha256: snapshot.replace(/^sha256:/, ""),
  });
  const includedSourceKeys = new Set(sources.map((source) => source.key));
  if (rendered.references.some((link) => !includedSourceKeys.has(link.id))) throw new Error("A selected sheet shows a linked drawing that isn't pinned in the handoff. Review its references first.");
  const pages = rendered.sheetPdfs.map((page, i) => ({ name: `page-${i + 1}.pdf`, bytes: page.bytes }));
  const packagePdf = { name: "handoff.pdf", bytes: rendered.pdf.bytes };
  const manifest: HandoffManifest = {
    schema: "discipline-handoff/v1", modelId: frozen.modelId, modelRevision: frozen.revision, snapshotDigest: snapshot,
    ...(packageName === undefined ? {} : { packageName }), targetDiscipline, sources,
    sheets: rendered.sheetPdfs.map((page, i) => ({ id: page.sheetId, number: page.number, title: page.title, page: rendered.sheets[i]!.page, pdf: fileRef(pages[i]!) })),
    packagePdf: fileRef(packagePdf), exclusions,
  };
  const manifestBytes = canonicalBytes(manifest);
  return { manifest, manifestBytes, manifestDigest: payloadDigest(manifestBytes), reviewFiles: [packagePdf, ...pages], printNotes: rendered.printNotes };
}

/** Existing host identity signs this exact review packet, not a mutable live sheet or an arbitrary approval flag. */
export function handoffApprovalBytes(manifest: HandoffManifest, manifestDigest: string): Uint8Array {
  return canonicalBytes({ kind: "review-discipline-handoff/v1", modelId: manifest.modelId, modelRevision: manifest.modelRevision,
    targetDiscipline: manifest.targetDiscipline, manifestDigest });
}

/**
 * Return the exact reviewed bytes after normal issue holds and an existing person's verified approval.
 * The host supplies live state and its own authority check. This does not publish, send or store a file.
 */
export async function releaseDisciplineHandoff(
  prepared: PreparedHandoff,
  current: { readonly model: ModelState; readonly sources: readonly CoordinationSource[]; readonly sheetApprovals: readonly SheetApproval[] },
  review: { readonly signature: SignatureEnvelope; readonly identities: Pick<IdentityProviderRegistry, "verifyEnvelope">;
    readonly canApprove: (signer: SignatureEnvelope["signer"], manifest: HandoffManifest) => boolean },
): Promise<readonly HandoffFile[]> {
  const bytes = Uint8Array.from(prepared.manifestBytes);
  const files = prepared.reviewFiles.map((file) => ({ name: file.name, bytes: Uint8Array.from(file.bytes) }));
  const manifestDigest = payloadDigest(bytes);
  if (manifestDigest !== prepared.manifestDigest) throw new Error("The review manifest changed. Prepare and review it again.");
  const manifest = JSON.parse(new TextDecoder().decode(bytes)) as HandoffManifest;
  if (manifest.schema !== "discipline-handoff/v1" || manifest.modelId !== current.model.modelId ||
      manifest.modelRevision !== current.model.revision || manifest.snapshotDigest !== snapshotDigest(current.model)) {
    throw new Error("The model changed after review. Prepare the handoff again.");
  }
  const resolved = selectedSources(manifest.sources, current.sources);
  if (payloadDigest(canonicalBytes(resolved)) !== payloadDigest(canonicalBytes(manifest.sources))) throw new Error("A source changed after review. Prepare the handoff again.");
  const { sheets, missing } = resolveSetSheets(current.model, manifest.sheets.map((sheet) => sheet.id));
  if (missing.length || sheets.length === 0) throw new Error("A reviewed sheet is no longer available.");
  signaturesPermit(current.model, sheets, current.sheetApprovals);
  const expected = [manifest.packagePdf, ...manifest.sheets.map((sheet) => sheet.pdf)];
  if (files.length !== expected.length || files.some((file, i) => {
    const pin = expected[i]!;
    const name = i === 0 ? "handoff.pdf" : `page-${i}.pdf`;
    return file.name !== name || pin.name !== name || pin.bytes !== file.bytes.byteLength || pin.digest !== payloadDigest(file.bytes);
  })) throw new Error("A printable file no longer matches the review. Prepare and review it again.");
  const checked = await review.identities.verifyEnvelope(review.signature, handoffApprovalBytes(manifest, manifestDigest));
  if (checked.status !== "valid" || !review.canApprove(checked.signer, manifest)) throw new Error("The exact handoff still needs approval from an authorized person.");
  return [{ name: "manifest.json", bytes }, ...files];
}
