/**
 * Server-observed provenance ("How the AI got here") for a hosted approval page.
 *
 * For outside assistants on the hosted app, the server builds the script,
 * checks/previews, and read summaries itself from the tool calls it served in
 * that session — never from what the assistant claims. Only `agentRun` (when
 * supplied under `_meta["mutinybim/agent-run"]`) comes from the assistant, so
 * it is always read with `{ trusted: false }` and marked `verified: false`
 * ("reported by the assistant, not checked").
 */
import { z } from "zod";
import {
  agentRunOf, cleanForRecord, extractDeclaredReads, sha384Of, summarizeDeclaredReads,
  type AgentRun, type ApprovalTrail,
} from "@permitzip/bim-agent";

export const PROVENANCE_FORMAT = "script-provenance/v1" as const;

const MAX_SCRIPT_CHARS = 16_000;
const MAX_PREVIEW_ENTRIES = 16;
const MAX_REMEMBERED_SCRIPTS = 24;
const MAX_REASONS = 4;
const MAX_LEVELS = 8;
const MAX_LOOKUPS = 12;
const MAX_QUERIED_IDS = 500;

export interface ApprovalProvenance {
  readonly format: typeof PROVENANCE_FORMAT;
  readonly trail: ApprovalTrail;
  readonly agentRun: AgentRun | null;
}

function boundedList<T extends z.ZodType>(item: T, max: number) {
  return z.unknown().refine((value) => Array.isArray(value) && value.length <= max).pipe(z.array(item));
}

const agentRunSchema: z.ZodType<AgentRun> = z.looseObject({
  runId: z.string().max(128),
  agentName: z.string().max(160),
  endpointId: z.string().max(160).nullable(),
  llmModel: z.string().max(160).nullable(),
  upstreamId: z.string().max(160).nullable(),
  aiVendor: z.string().max(160).nullable(),
  profile: z.looseObject({ id: z.string().max(160), version: z.string().max(64) }).nullable(),
  calls: z.int().nonnegative(),
  tokens: z.looseObject({
    input: z.int().nonnegative(),
    output: z.int().nonnegative(),
    cacheRead: z.int().nonnegative(),
    cacheWrite: z.int().nonnegative(),
    reasoning: z.int().nonnegative(),
    total: z.int().nonnegative(),
  }),
  cost: z.looseObject({
    usd: z.number().nonnegative().nullable(),
    source: z.enum(["endpoint", "price-table", "mixed", "unknown"]),
    unpricedCalls: z.int().nonnegative(),
  }),
  verified: z.boolean(),
});

const trailSchema: z.ZodType<ApprovalTrail> = z.looseObject({
  script: z.looseObject({
    source: z.string().max(MAX_SCRIPT_CHARS + 32).nullable(),
    digest: z.string().max(160).nullable(),
    outputHash: z.string().max(160).nullable().optional(),
    declaredReads: boundedList(z.string().max(160), 32).optional(),
  }).optional(),
  checks: z.looseObject({
    total: z.int().nonnegative(),
    failed: z.int().nonnegative(),
    reasons: boundedList(z.string().max(120), MAX_REASONS),
  }),
  previews: z.looseObject({
    total: z.int().nonnegative(),
    lastStatus: z.string().max(80).nullable(),
    lastFindings: z.int().nonnegative().nullable(),
    outputHash: z.string().max(160).nullable(),
  }),
  read: z.looseObject({
    queriedCount: z.int().nonnegative(),
    queriedLevels: boundedList(z.string().max(80), MAX_LEVELS),
    lookups: boundedList(z.string().max(160), MAX_LOOKUPS),
    declaredReads: boundedList(z.string().max(160), 32),
  }),
});

const provenanceSchema: z.ZodType<ApprovalProvenance> = z.looseObject({
  format: z.literal(PROVENANCE_FORMAT),
  trail: trailSchema,
  agentRun: agentRunSchema.nullable(),
});

/** Reads bounded provenance evidence from an approval's `landing` payload (standalone or attached to a plan review). */
export function approvalProvenance(landing: unknown): ApprovalProvenance | undefined {
  if (!landing || typeof landing !== "object") return undefined;
  const direct = provenanceSchema.safeParse(landing);
  if (direct.success) return direct.data;
  if ("provenance" in landing) {
    const nested = provenanceSchema.safeParse((landing as { provenance: unknown }).provenance);
    if (nested.success) return nested.data;
  }
  return undefined;
}

/** Attaches provenance to an approval's `landing` payload without altering existing `script-plan/v1` or `pull-picture/v1` envelopes. */
export function withApprovalProvenance(landing: unknown, provenance: ApprovalProvenance | undefined): unknown {
  if (!provenance) return landing;
  if (landing && typeof landing === "object" && !Array.isArray(landing)) {
    return { ...(landing as Record<string, unknown>), provenance };
  }
  return provenance;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseToolBody(result: unknown): { readonly body: Record<string, unknown>; readonly isError: boolean } {
  const isError = isRecord(result) && result.isError === true;
  if (!isRecord(result) || !Array.isArray(result.content)) return { body: {}, isError };
  const content: readonly unknown[] = result.content;
  const first: unknown = content[0];
  const text = isRecord(first) && typeof first.text === "string" ? first.text : "";
  if (!text.trimStart().startsWith("{")) return { body: {}, isError };
  try {
    const parsed: unknown = JSON.parse(text);
    return { body: isRecord(parsed) ? parsed : {}, isError };
  } catch {
    return { body: {}, isError };
  }
}

function boundedSet<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

interface ObservedPreviewScript {
  readonly source: string;
  readonly digest: string;
  readonly declaredReads: readonly string[];
}

/**
 * Bounded per-MCP-session observer of tool calls served by the hosted server.
 * Lives only in memory for the duration of the session; when an approval is
 * created, a bounded snapshot is stored on that waiting approval only.
 */
export class SessionProvenanceTracker {
  private checksTotal = 0;
  private checksFailed = 0;
  private readonly failureReasons = new Set<string>();
  private previewsTotal = 0;
  private lastPreviewStatus: string | null = null;
  private lastPreviewFindings: number | null = null;
  private lastPreviewHash: string | null = null;
  private readonly queriedIds = new Set<string>();
  private readonly queriedLevels = new Set<string>();
  private readonly lookups = new Set<string>();
  private readonly scriptsById = new Map<string, string>();
  private readonly previewsByHash = new Map<string, ObservedPreviewScript>();

  private resolveSource(scriptArg: unknown): string | null {
    if (!isRecord(scriptArg)) return null;
    if (typeof scriptArg.source === "string") return scriptArg.source;
    if (typeof scriptArg.id !== "string") return null;
    const base = this.scriptsById.get(scriptArg.id);
    if (!base) return null;
    if (!Array.isArray(scriptArg.replace)) return base;
    let source = base;
    for (const patch of scriptArg.replace) {
      if (!isRecord(patch) || typeof patch.old !== "string" || typeof patch.new !== "string") return null;
      const at = source.indexOf(patch.old);
      if (at < 0 || source.indexOf(patch.old, at + 1) >= 0) return null;
      source = source.slice(0, at) + patch.new + source.slice(at + patch.old.length);
    }
    return source;
  }

  /** Observe one completed tool call served in this session. Never throws. */
  async observe(toolName: string, args: unknown, result: unknown): Promise<void> {
    if (toolName !== "bim_check_output" && toolName !== "bim_run_script" && toolName !== "bim_query_elements" && toolName !== "bim_script_reference") {
      return;
    }
    const given = isRecord(args) ? args : null;
    const { body, isError } = parseToolBody(result);

    if (toolName === "bim_check_output") {
      this.checksTotal++;
      const source = this.resolveSource(given?.script);
      if (source && typeof body.script_id === "string") {
        boundedSet(this.scriptsById, body.script_id, source, MAX_REMEMBERED_SCRIPTS);
      }
      const findings: readonly unknown[] = Array.isArray(body.findings) ? body.findings : [];
      const ok = !isError && body.status === "ok" && findings.length === 0;
      if (!ok) {
        this.checksFailed++;
        const first: unknown = findings[0];
        const reason = isRecord(first) && typeof first.code === "string" ? first.code
          : isRecord(first) && typeof first.message === "string" ? first.message
          : typeof body.message === "string" ? body.message
          : typeof body.status === "string" ? body.status : "failed";
        if (this.failureReasons.size < MAX_REASONS) {
          this.failureReasons.add(cleanForRecord(reason, 80));
        }
      }
      return;
    }

    if (toolName === "bim_run_script") {
      this.previewsTotal++;
      const source = this.resolveSource(given?.script);
      if (source && typeof body.script_id === "string") {
        boundedSet(this.scriptsById, body.script_id, source, MAX_REMEMBERED_SCRIPTS);
      }
      const status = typeof body.status === "string" ? cleanForRecord(body.status, 60) : (isError ? "error" : null);
      const findings = Array.isArray(body.findings) ? body.findings.length : null;
      const applyArgs = isRecord(body.apply_with) && isRecord(body.apply_with.args) ? body.apply_with.args : null;
      const outputHash = applyArgs && typeof applyArgs.output_hash === "string" ? applyArgs.output_hash : null;
      this.lastPreviewStatus = status;
      this.lastPreviewFindings = findings;
      if (outputHash) this.lastPreviewHash = outputHash;
      if (source && outputHash && !isError && body.status === "previewed") {
        const explicitReads = isRecord(given?.script) ? given.script.reads : undefined;
        const declaredReads = summarizeDeclaredReads(extractDeclaredReads(source, explicitReads ?? (isRecord(body.reads) ? body.reads : undefined)));
        const digest = await sha384Of(source);
        boundedSet(this.previewsByHash, outputHash, {
          source: cleanForRecord(source, MAX_SCRIPT_CHARS),
          digest,
          declaredReads,
        }, MAX_PREVIEW_ENTRIES);
      }
      return;
    }

    if (toolName === "bim_query_elements" && !isError) {
      const asked: readonly unknown[] = Array.isArray(given?.ids) ? given.ids : [];
      const rows: readonly unknown[] = Array.isArray(body.rows) ? body.rows : [];
      for (const id of asked) if (typeof id === "string" && this.queriedIds.size < MAX_QUERIED_IDS) this.queriedIds.add(id);
      for (const row of rows) {
        if (!isRecord(row)) continue;
        if (typeof row.id === "string" && this.queriedIds.size < MAX_QUERIED_IDS) this.queriedIds.add(row.id);
        if (typeof row.level === "string" && row.level && this.queriedLevels.size < MAX_LEVELS) {
          this.queriedLevels.add(cleanForRecord(row.level, 60));
        }
      }
      if (typeof given?.level === "string" && given.level && this.queriedLevels.size < MAX_LEVELS) {
        this.queriedLevels.add(cleanForRecord(given.level, 60));
      }
      return;
    }

    if (toolName === "bim_script_reference" && given) {
      const parts = ["search", "namespace", "topic", "example", "name"].flatMap((k) => (typeof given[k] === "string" ? [`${k}: ${given[k]}`] : []));
      if (parts.length && this.lookups.size < MAX_LOOKUPS) {
        this.lookups.add(cleanForRecord(parts.join(", "), 120));
      }
    }
  }

  /**
   * Builds a bounded snapshot for a waiting approval. `extra` is read with `{ trusted: false }` because an outside
   * assistant's `_meta["mutinybim/agent-run"]` is a client self-report, never verified by this server.
   */
  snapshot(outputHash: string | undefined, extra: unknown): ApprovalProvenance | undefined {
    const matched = outputHash ? this.previewsByHash.get(outputHash) : undefined;
    const agentRun = agentRunOf(extra, { trusted: false });
    const hasObserved = Boolean(matched) || this.checksTotal > 0 || this.previewsTotal > 0 || this.queriedIds.size > 0 || this.lookups.size > 0;
    if (!hasObserved && !agentRun) return undefined;
    const trail: ApprovalTrail = {
      ...(matched ? {
        script: {
          source: matched.source,
          digest: matched.digest,
          outputHash: outputHash ?? null,
          declaredReads: matched.declaredReads,
        },
      } : {}),
      checks: {
        total: this.checksTotal,
        failed: this.checksFailed,
        reasons: [...this.failureReasons],
      },
      previews: {
        total: this.previewsTotal,
        lastStatus: this.lastPreviewStatus,
        lastFindings: this.lastPreviewFindings,
        outputHash: outputHash ?? this.lastPreviewHash,
      },
      read: {
        queriedCount: this.queriedIds.size,
        queriedLevels: [...this.queriedLevels],
        lookups: [...this.lookups].slice(0, 6),
        declaredReads: matched?.declaredReads ?? [],
      },
    };
    return { format: PROVENANCE_FORMAT, trail, agentRun };
  }
}
