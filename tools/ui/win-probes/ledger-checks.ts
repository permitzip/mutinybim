// SPDX-License-Identifier: Apache-2.0
/**
 * Rules that tie the Windows probe findings ledger to the captures behind it
 * and to the code that relies on it (permitzip/mutinybim#3526).
 *
 * Dev-only, like the rest of `tools/ui/win-probes/`: never imported by product
 * code, runs no probe, reads no screen. Three rules:
 *
 *  - Citations: driver code cites a ledger row in a comment as `ledger: W2-1`
 *    (a comma list is allowed: `ledger: W2-1, W3-1`). Every cited row must exist.
 *    Citing a `deferred` row means the code rests on an assumption nobody has
 *    measured yet, so it fails unless the caller allows it.
 *  - Ledger captures: a row's `captureRef` must name a committed capture under
 *    `captures/`, for the row's own probe, that passes the capture gate and the
 *    redaction check, and whose normalized twin is committed beside it and
 *    matches the capture.
 *  - Committed captures: every JSON file under `captures/` is checked, whether
 *    or not a row cites it, and an unredacted `*.raw.json` is refused outright.
 */

import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { canonicalize } from "@permitzip/bim-authorship";
import {
  PROBE_IDS,
  normalizeProbeCapture,
  probeIdSchema,
  validateCaptureFile,
  type FindingsLedger,
  type JsonValue,
  type ProbeId,
} from "./probe-corpus";

/** Folder, relative to the win-probes folder, that holds committed redacted captures. */
export const CAPTURES_DIR = "captures";

/** Suffix of a normalized twin committed beside its capture: `W2.json` → `W2.normalized.json`. */
export const NORMALIZED_TWIN_SUFFIX = ".normalized.json";

/** Suffix of an unredacted capture, which must never be committed. */
export const RAW_CAPTURE_SUFFIX = ".raw.json";

// `ledger:` then one or more row-shaped ids. The id shape is loose on purpose
// (`W\d+`), so a citation of a probe that does not exist is caught as unknown
// instead of silently not matching.
const CITATION_RE = /\bledger:\s*(W\d+-\d+(?:\s*,\s*W\d+-\d+)*)/g;
const CITED_ID_RE = /W\d+-\d+/g;

export interface LedgerCitation {
  readonly file: string;
  readonly line: number;
  readonly rowId: string;
}

export interface CitationCheckOptions {
  /** Let code cite rows that are still `deferred`. Off by default. */
  readonly allowDeferred?: boolean;
}

export interface CitationCheckResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  /** Citations of rows that are still `deferred`, whether or not they are allowed. */
  readonly deferred: readonly LedgerCitation[];
}

export interface CorpusCheckResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

export interface TwinDifference {
  readonly path: string;
  readonly expected: JsonValue | undefined;
  readonly actual: JsonValue | undefined;
}

/** Find every `ledger: W<n>-<m>` citation in one source text, with its 1-based line. */
export function findLedgerCitations(text: string, file: string): LedgerCitation[] {
  const citations: LedgerCitation[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    for (const match of line.matchAll(CITATION_RE)) {
      for (const id of (match[1] ?? "").matchAll(CITED_ID_RE)) {
        citations.push({ file, line: i + 1, rowId: id[0] });
      }
    }
  }
  return citations;
}

/** Check citations against the ledger: unknown rows fail, deferred rows fail unless allowed. */
export function checkLedgerCitations(
  ledger: FindingsLedger,
  citations: readonly LedgerCitation[],
  options?: CitationCheckOptions,
): CitationCheckResult {
  const rowsById = new Map(ledger.rows.map((row) => [row.id, row]));
  const errors: string[] = [];
  const deferred: LedgerCitation[] = [];
  for (const citation of citations) {
    const where = `${citation.file}:${citation.line}`;
    const row = rowsById.get(citation.rowId);
    if (!row) {
      errors.push(`${where} cites ledger row "${citation.rowId}", which the ledger does not have.`);
      continue;
    }
    if (row.verdict === "deferred") {
      deferred.push(citation);
      if (!options?.allowDeferred) {
        errors.push(
          `${where} cites ledger row "${citation.rowId}", which is still deferred: run probe ${row.probeId} and record what it observed first.`,
        );
      }
    }
  }
  return { ok: errors.length === 0, errors, deferred };
}

/** The normalized twin path that belongs beside a capture path. */
export function normalizedTwinPath(capturePath: string): string {
  return capturePath.replace(/\.json$/i, "") + NORMALIZED_TWIN_SUFFIX;
}

function pathInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel.length > 0 && !rel.startsWith("..") && !path.isAbsolute(rel);
}

// Only the checked-in evidence tree may supply the capture and its normalized twin.
function hasLink(root: string, file: string): boolean {
  let part = root;
  for (const name of ["", ...path.relative(root, file).split(path.sep)]) {
    part = path.join(part, name);
    if (lstatSync(part, { throwIfNoEntry: false })?.isSymbolicLink()) return true;
  }
  return false;
}

function readJson(filePath: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(readFileSync(filePath, "utf8")) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * List where a committed twin differs from the twin the capture produces now.
 * An empty list means a re-run diffs empty; anything else is drift or a stale twin.
 */
export function diffNormalizedTwins(expected: unknown, actual: unknown, at = "$"): TwinDifference[] {
  const same =
    expected === undefined || actual === undefined
      ? expected === actual
      : canonicalize(expected as JsonValue) === canonicalize(actual as JsonValue);
  if (same) return [];
  const isRecord = (v: unknown): v is Record<string, JsonValue> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  if (isRecord(expected) && isRecord(actual)) {
    const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
    return keys.flatMap((k) => diffNormalizedTwins(expected[k], actual[k], `${at}.${k}`));
  }
  if (Array.isArray(expected) && Array.isArray(actual) && expected.length === actual.length) {
    return expected.flatMap((item, i) => diffNormalizedTwins(item, actual[i], `${at}[${i}]`));
  }
  return [{ path: at, expected: expected as JsonValue | undefined, actual: actual as JsonValue | undefined }];
}

function checkTwin(probeId: ProbeId, capturePath: string, label: string): string[] {
  const twinPath = normalizedTwinPath(capturePath);
  if (lstatSync(twinPath, { throwIfNoEntry: false })?.isSymbolicLink()) return [`${label}: normalized twin must not be a symbolic link.`];
  if (!existsSync(twinPath)) {
    return [`${label}: normalized twin is missing beside the capture (expected ${path.basename(twinPath)}).`];
  }
  const errors = validateCaptureFile(probeId, twinPath, "normalized", true).map((e) => `${label}: ${e}`);
  if (errors.length > 0) return errors;
  const capture = readJson(capturePath);
  const twin = readJson(twinPath);
  if (!capture.ok || !twin.ok) return [`${label}: could not read the capture and its normalized twin.`];
  const differences = diffNormalizedTwins(normalizeProbeCapture(capture.value), twin.value);
  if (differences.length > 0) {
    const shown = differences.slice(0, 5).map((d) => d.path).join(", ");
    errors.push(
      `${label}: normalized twin ${path.basename(twinPath)} does not match its capture at ${shown}${differences.length > 5 ? ", ..." : ""}. Regenerate it with serializeNormalizedTwin.`,
    );
  }
  return errors;
}

/** Check every row's `captureRef`: inside `captures/`, the row's own probe, gated, redacted, twinned. */
export function checkLedgerCaptures(ledger: FindingsLedger, winProbesDir: string): CorpusCheckResult {
  const capturesRoot = path.resolve(winProbesDir, CAPTURES_DIR);
  const errors: string[] = [];
  for (const row of ledger.rows) {
    if (row.captureRef === null) continue;
    const label = `ledger row ${row.id}`;
    const ref = row.captureRef.replace(/\\/g, "/");
    const capturePath = path.resolve(winProbesDir, ref);
    if (path.isAbsolute(row.captureRef) || !pathInside(capturesRoot, capturePath)) {
      errors.push(`${label}: captureRef "${row.captureRef}" must be a relative path under ${CAPTURES_DIR}/.`);
      continue;
    }
    const relative = path.relative(capturesRoot, capturePath).toLowerCase();
    if (relative.split(path.sep)[0] === "raw" || !relative.endsWith(".json") || hasLink(capturesRoot, capturePath)) {
      errors.push(`${label}: a committed JSON capture outside raw/ is required. Symbolic links are not allowed.`);
      continue;
    }
    if (relative.endsWith(RAW_CAPTURE_SUFFIX) || relative.endsWith(NORMALIZED_TWIN_SUFFIX)) {
      errors.push(`${label}: captureRef "${row.captureRef}" must name the redacted capture, not a raw capture or a twin.`);
      continue;
    }
    const captureErrors = validateCaptureFile(row.probeId, capturePath, "capture", true);
    errors.push(...captureErrors.map((e) => `${label}: ${e}`));
    if (captureErrors.length === 0) errors.push(...checkTwin(row.probeId, capturePath, label));
  }
  return { ok: errors.length === 0, errors };
}

function listJsonFiles(dir: string, errors: string[], root = dir): string[] {
  const info = lstatSync(dir, { throwIfNoEntry: false });
  if (!info) return [];
  if (!info.isDirectory()) {
    errors.push(`${path.basename(dir)} must be a directory, without symbolic links.`);
    return [];
  }
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const entry = lstatSync(full);
    if (entry.isSymbolicLink()) {
      errors.push(`${path.relative(root, full)}: symbolic links are not allowed in committed captures.`);
    } else if (entry.isDirectory()) {
      // captures/raw/ is git-ignored scratch space for unredacted runs on a person's machine.
      if (name !== "raw" || path.dirname(full) !== root) out.push(...listJsonFiles(full, errors, root));
    } else if (name.toLowerCase().endsWith(".json")) {
      if (entry.isFile()) out.push(full);
      else errors.push(`${path.relative(root, full)}: expected a regular file.`);
    }
  }
  return out;
}

/** Check every JSON file under `captures/`, cited or not. */
export function checkCommittedCaptures(winProbesDir: string): CorpusCheckResult {
  const capturesRoot = path.resolve(winProbesDir, CAPTURES_DIR);
  const errors: string[] = [];
  const files = listJsonFiles(capturesRoot, errors);
  // Use the discovered regular files. A capture can end in .JSON on a case-sensitive disk.
  const twins = new Set(files.filter((f) => {
    const name = f.toLowerCase();
    return !name.endsWith(RAW_CAPTURE_SUFFIX) && !name.endsWith(NORMALIZED_TWIN_SUFFIX);
  }).map(normalizedTwinPath));
  for (const file of files) {
    const label = path.relative(winProbesDir, file).replace(/\\/g, "/");
    if (file.toLowerCase().endsWith(RAW_CAPTURE_SUFFIX)) {
      errors.push(`${label}: unredacted raw captures must never be committed; redact it first.`);
      continue;
    }
    if (file.toLowerCase().endsWith(NORMALIZED_TWIN_SUFFIX)) {
      if (!twins.has(file)) errors.push(`${label}: normalized twin has no capture beside it.`);
      continue; // a twin with a capture is checked with that capture
    }
    const parsed = readJson(file);
    const probe =
      parsed.ok && typeof parsed.value === "object" && parsed.value !== null
        ? probeIdSchema.safeParse((parsed.value as Record<string, unknown>)["probeId"])
        : undefined;
    if (!probe?.success) {
      errors.push(`${label}: not a probe capture (needs valid JSON with a probeId of ${PROBE_IDS.join(", ")}).`);
      continue;
    }
    const captureErrors = validateCaptureFile(probe.data, file, "capture", true);
    errors.push(...captureErrors.map((e) => `${label}: ${e}`));
    if (captureErrors.length === 0) errors.push(...checkTwin(probe.data, file, label));
  }
  return { ok: errors.length === 0, errors };
}
