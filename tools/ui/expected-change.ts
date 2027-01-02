// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3515: judge a step's expected change
// against a baseline read before the step, so "already true" never counts as
// proof.
//
// A step that should change the screen names the change it expects. The driver
// reads that condition once before it sends anything (the baseline), then polls
// after. Only "false before, true after" proves the step did something.
//
// 1. `parseExpectedChange`: the closed set of conditions, checked by a strict
//    schema: `text`, `element {role?, name?}`, `gone {text | element}`, each
//    optionally scoped `within` one region, and `dialog: opened | closed`. The
//    wait is bounded to 1 to 120,000 ms. Anything else is refused as
//    `bad_condition`.
// 2. `evaluateExpectedCondition`: whether a condition holds on one
//    `ScreenLook` from `fail-closed-evidence.ts`, as three-state `Evidence`.
//    Presence and absence both go through main's `checkElementGone`, so a
//    match is enough to say something is there, but saying it is not there
//    needs a complete look with every field it needs readable.
// 3. `judgeExpectedChange`: `verified` (false, then true), `already_true`
//    (true before and after), `failed` (still false) or `unknown`, mapped onto
//    `ActionOutcome` from `action-retry-safety.ts`: only `verified` is ever
//    `confirmed`.
// 4. `waitForExpectedChange`: polls on an injected `LoopGuardClock` until the
//    condition holds or the wait runs out. A timeout is `met: false`, never an
//    error, and it retries nothing. It never runs past the session's time left.
//
// Pure: it reads only the looks it is given. It sends no input, takes no look
// of its own and mints no capture id.

import { z } from "zod";
import type { ActionOutcome } from "./action-retry-safety";
import {
  checkElementGone,
  isLookTrulyComplete,
  knownEvidence,
  unknownEvidence,
  type Evidence,
  type ScreenLook,
  type ScreenNode,
} from "./fail-closed-evidence";
import type { LoopGuardClock } from "./loop-guard";

// ---------------------------------------------------------------------------
// 1. The closed set of conditions
// ---------------------------------------------------------------------------

/** A control named by its accessibility role, its accessible name, or both. */
export interface ElementTarget {
  readonly role?: string | undefined;
  readonly name?: string | undefined;
}

/**
 * The expected change. Absence is written only as `gone`, so there is one way
 * to say it, and `gone` is met only on a complete look.
 */
export type ExpectedCondition =
  | { readonly text: string; readonly within?: ElementTarget | undefined }
  | { readonly element: ElementTarget; readonly within?: ElementTarget | undefined }
  | {
      readonly gone: { readonly text: string } | { readonly element: ElementTarget };
      readonly within?: ElementTarget | undefined;
    }
  | { readonly dialog: "opened" | "closed" };

export interface ExpectedChange {
  readonly condition: ExpectedCondition;
  readonly timeoutMs: number;
}

/** Wait bounds, in milliseconds. Every wait also counts against the session's time limit. */
export const EXPECTED_CHANGE_MIN_TIMEOUT_MS = 1;
export const EXPECTED_CHANGE_MAX_TIMEOUT_MS = 120_000;
export const EXPECTED_CHANGE_DEFAULT_POLL_MS = 100;

const words = z.string().min(1).max(200).refine((value) => value.trim().length > 0, "must not be blank");

const elementTargetSchema: z.ZodType<ElementTarget> = z
  .strictObject({ role: z.string().trim().min(1).max(64).optional(), name: words.optional() })
  .refine((target) => target.role !== undefined || target.name !== undefined, "an element needs a role or a name");

// Strict on purpose: this is a closed safety set, so a key it does not know
// (`absent`, `script`, `retries`) must fail, not be dropped.
const expectedConditionSchema: z.ZodType<ExpectedCondition> = z.union([
  z.strictObject({ text: words, within: elementTargetSchema.optional() }),
  z.strictObject({ element: elementTargetSchema, within: elementTargetSchema.optional() }),
  z.strictObject({
    gone: z.union([z.strictObject({ text: words }), z.strictObject({ element: elementTargetSchema })]),
    within: elementTargetSchema.optional(),
  }),
  z.strictObject({ dialog: z.enum(["opened", "closed"]) }),
]);

export const expectedChangeSchema: z.ZodType<ExpectedChange> = z.strictObject({
  condition: expectedConditionSchema,
  timeoutMs: z.number().int().min(EXPECTED_CHANGE_MIN_TIMEOUT_MS).max(EXPECTED_CHANGE_MAX_TIMEOUT_MS),
});

export interface ExpectedChangeIssue {
  readonly path: string;
  readonly message: string;
}

export type ParseExpectedChangeResult =
  | { readonly ok: true; readonly expectation: ExpectedChange }
  | {
      readonly ok: false;
      readonly errorCode: "bad_condition";
      readonly message: string;
      readonly issues: readonly ExpectedChangeIssue[];
    };

/** Checks an expected change from a caller. Nothing is sent when it is refused. */
export function parseExpectedChange(input: unknown): ParseExpectedChangeResult {
  const parsed = expectedChangeSchema.safeParse(input);
  if (parsed.success) return { ok: true, expectation: parsed.data };
  const issues = parsed.error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join(".") : "$",
    message: issue.message,
  }));
  return {
    ok: false,
    errorCode: "bad_condition",
    message:
      `The expected change is not one of the known conditions, or its wait is outside ` +
      `${EXPECTED_CHANGE_MIN_TIMEOUT_MS} to ${EXPECTED_CHANGE_MAX_TIMEOUT_MS} ms.`,
    issues,
  };
}

// ---------------------------------------------------------------------------
// 2. A condition on one look
// ---------------------------------------------------------------------------

const DIALOG_ROLES = new Set(["dialog", "alertdialog"]);
const normal = (value: string): string => value.replace(/\s+/g, " ").trim();

type Target = { readonly text: string } | ElementTarget;

/** Whether one node matches a target, on its own fields only. */
function nodeMatches(node: ScreenNode, target: Target): Evidence<boolean> {
  if ("text" in target) {
    if (node.name.state === "unknown") return unknownEvidence(`name of "${node.id}" could not be read`);
    return knownEvidence(node.name.state === "known" && normal(node.name.value).includes(normal(target.text)));
  }
  let unreadable: string | null = null;
  if (target.role !== undefined) {
    if (node.role.state === "unknown") unreadable = `role of "${node.id}" could not be read`;
    else if (node.role.state !== "known" || node.role.value.trim().toLowerCase() !== target.role.trim().toLowerCase()) {
      return knownEvidence(false);
    }
  }
  if (target.name !== undefined) {
    if (node.name.state === "unknown") unreadable = `name of "${node.id}" could not be read`;
    else if (node.name.state !== "known" || normal(node.name.value) !== normal(target.name)) return knownEvidence(false);
  }
  return unreadable === null ? knownEvidence(true) : unknownEvidence(unreadable);
}

function isDialog(node: ScreenNode): Evidence<boolean> {
  if (node.role.state === "unknown") return unknownEvidence(`role of "${node.id}" could not be read`);
  return knownEvidence(node.role.state === "known" && DIALOG_ROLES.has(node.role.value.trim().toLowerCase()));
}

/** Whether `node` is `rootId` or below it, following `parentId`. Unknown when the chain cannot be read. */
function insideRegion(node: ScreenNode, rootId: string, byId: ReadonlyMap<string, ScreenNode>): Evidence<boolean> {
  const seen = new Set<string>();
  for (let current: ScreenNode | undefined = node; current !== undefined; ) {
    if (current.id === rootId) return knownEvidence(true);
    if (seen.has(current.id)) return unknownEvidence(`parent chain of "${node.id}" loops`);
    seen.add(current.id);
    const parent: Evidence<string | null> = current.parentId;
    if (parent.state === "unknown") return unknownEvidence(`parent of "${current.id}" could not be read`);
    if (parent.state === "absent" || parent.value === null) return knownEvidence(false);
    const next = byId.get(parent.value);
    if (next === undefined) return unknownEvidence(`parent "${parent.value}" of "${current.id}" is not in the look`);
    current = next;
  }
  return knownEvidence(false);
}

/** Presence of a target as three-state evidence, through main's fail-closed gone check. */
function presence(look: ScreenLook, predicate: (node: ScreenNode) => Evidence<boolean>): Evidence<boolean> {
  const checked = checkElementGone(look, predicate);
  switch (checked.outcome) {
    case "still_present": return knownEvidence(true);
    case "gone": return knownEvidence(false);
    case "unknown": return unknownEvidence(checked.detail);
  }
}

/**
 * Whether a condition holds on one look. `known(true)` and `known(false)` only
 * on positive evidence; anything else is `unknown`, never false (#3498).
 */
export function evaluateExpectedCondition(condition: ExpectedCondition, look: ScreenLook): Evidence<boolean> {
  // A hidden or unavailable observation may still carry nodes from a stale look.
  if (look.observationStatus === "hidden_for_privacy" || look.observationStatus === "unavailable") {
    return unknownEvidence("the screen could not be observed");
  }
  if ("dialog" in condition) {
    const open = presence(look, isDialog);
    if (open.state !== "known") return open;
    return knownEvidence(condition.dialog === "opened" ? open.value : !open.value);
  }

  const wantGone = "gone" in condition;
  const target: Target =
    "text" in condition ? { text: condition.text }
    : "element" in condition ? condition.element
    : "text" in condition.gone ? { text: condition.gone.text }
    : condition.gone.element;

  let predicate = (node: ScreenNode): Evidence<boolean> => nodeMatches(node, target);

  if (condition.within !== undefined) {
    const within = condition.within;
    if (!isLookTrulyComplete(look)) {
      return unknownEvidence("the look was cut short, so its scope may match a region it did not see");
    }
    const roots: ScreenNode[] = [];
    for (const node of look.nodes) {
      const hit = nodeMatches(node, within);
      if (hit.state === "unknown") return unknownEvidence("a field of the region it is scoped to could not be read");
      if (hit.state === "known" && hit.value) roots.push(node);
    }
    const [root, ...others] = roots;
    if (root === undefined) {
      // A region missing from a complete look does not hold the text. That is
      // not proof that something has gone.
      return wantGone ? unknownEvidence("the region it is scoped to is not on the screen") : knownEvidence(false);
    }
    if (others.length > 0) return unknownEvidence("more than one region matches its scope");
    const byId = new Map(look.nodes.map((node) => [node.id, node] as const));
    predicate = (node) => {
      const hit = nodeMatches(node, target);
      if (hit.state !== "known" || !hit.value) return hit;
      return insideRegion(node, root.id, byId);
    };
  }

  const found = presence(look, predicate);
  if (!wantGone || found.state !== "known") return found;
  return knownEvidence(!found.value);
}

// ---------------------------------------------------------------------------
// 3. Judging the change against its baseline
// ---------------------------------------------------------------------------

/**
 * `verified`: false before, true after. `already_true`: true before and after,
 * so the step proved nothing. `failed`: still false when the wait ran out.
 * `unknown`: the baseline or the last read could not be trusted.
 */
export type ExpectedChangeVerdict = "verified" | "already_true" | "failed" | "unknown";

export function judgeExpectedChange(before: Evidence<boolean>, after: Evidence<boolean>): ExpectedChangeVerdict {
  if (before.state !== "known" || after.state !== "known") return "unknown";
  if (!after.value) return "failed";
  return before.value ? "already_true" : "verified";
}

/** How the step that carried the expectation is reported. Only `verified` is ever `confirmed`. */
export function expectedChangeActionOutcome(
  verdict: ExpectedChangeVerdict,
): Extract<ActionOutcome, "confirmed" | "unverifiable" | "failed_after_send"> {
  switch (verdict) {
    case "verified": return "confirmed";
    case "failed": return "failed_after_send";
    case "already_true":
    case "unknown": return "unverifiable";
  }
}

// ---------------------------------------------------------------------------
// 4. The wait
// ---------------------------------------------------------------------------

export interface WaitForExpectedChangeOptions {
  /** The condition read before the step sent anything. */
  readonly baseline: Evidence<boolean>;
  /** One fresh read of the condition. An error it throws (a refusal, for example) reaches the caller. */
  readonly read: () => Promise<Evidence<boolean>>;
  readonly clock: LoopGuardClock;
  readonly timeoutMs: number;
  readonly pollIntervalMs?: number | undefined;
  /** Time left in the session. A wait never runs past it. */
  readonly remainingMs?: number | undefined;
}

export interface ExpectedChangeWaitResult {
  /** True only when the last read said the condition holds. A timeout is `met: false`, never an error. */
  readonly met: boolean;
  readonly verdict: ExpectedChangeVerdict;
  readonly outcome: Extract<ActionOutcome, "confirmed" | "unverifiable" | "failed_after_send">;
  readonly baseline: Evidence<boolean>["state"];
  readonly elapsedMs: number;
  readonly reads: number;
}

const waitTimingSchema = z.strictObject({
  timeoutMs: z.number().int().min(EXPECTED_CHANGE_MIN_TIMEOUT_MS).max(EXPECTED_CHANGE_MAX_TIMEOUT_MS),
  pollIntervalMs: z.number().int().min(10).max(EXPECTED_CHANGE_MAX_TIMEOUT_MS),
  remainingMs: z.number().int().min(0).optional(),
});

/**
 * Polls `read` until the condition holds or the wait runs out, then judges the
 * last read against `baseline`. It stops at the first read that says the
 * condition holds and retries nothing itself. Each read is bounded by the time
 * left: no read starts after the deadline, and a read still running at the
 * deadline, or finishing after it, counts as unknown, never as met.
 */
export async function waitForExpectedChange(options: WaitForExpectedChangeOptions): Promise<ExpectedChangeWaitResult> {
  const timing = waitTimingSchema.parse({
    timeoutMs: options.timeoutMs,
    pollIntervalMs: options.pollIntervalMs ?? EXPECTED_CHANGE_DEFAULT_POLL_MS,
    ...(options.remainingMs !== undefined ? { remainingMs: options.remainingMs } : {}),
  });
  const { clock, baseline, read } = options;
  const budget = Math.min(timing.timeoutMs, timing.remainingMs ?? timing.timeoutMs);
  const startedAt = clock.now();
  if (!Number.isFinite(startedAt)) throw new RangeError("LoopGuardClock.now() must return a finite millisecond timestamp.");

  let observedAt = startedAt;
  const now = () => {
    const at = clock.now();
    if (!Number.isFinite(at) || at < observedAt) throw new RangeError("LoopGuardClock must be finite and monotonic.");
    observedAt = at;
    return at;
  };
  const done = (last: Evidence<boolean>, reads: number): ExpectedChangeWaitResult => {
    const verdict = reads === 0 ? "unknown" : judgeExpectedChange(baseline, last);
    return Object.freeze({
      met: last.state === "known" && last.value,
      verdict,
      outcome: expectedChangeActionOutcome(verdict),
      baseline: baseline.state,
      elapsedMs: observedAt - startedAt,
      reads,
    });
  };

  const deadline = startedAt + budget;
  let last: Evidence<boolean> = unknownEvidence("not read");
  for (let reads = 0; ; ) {
    const left = deadline - now();
    if (left <= 0) return done(last, reads);
    reads += 1;
    const observed = await readBefore(read, left);
    const at = now();
    if (observed === undefined || at >= deadline) {
      // The watchdog can expire while a virtual clock is stopped inside a stalled read.
      observedAt = Math.max(at, deadline);
      return done(unknownEvidence("the read did not finish in time"), reads);
    }
    last = observed;
    if (last.state === "known" && last.value) return done(last, reads);
    await clock.sleep(Math.min(timing.pollIntervalMs, deadline - at));
    if (now() === at) throw new Error("LoopGuardClock.sleep() did not advance clock.now().");
  }
}

// A poll sleep advances an injected clock. It cannot also serve as a cancellable
// watchdog for a concurrent read. Start the timer before calling the reader and
// disarm it on every exit, including a refusal. The race observes late rejections.
async function readBefore(
  read: () => Promise<Evidence<boolean>>,
  leftMs: number,
): Promise<Evidence<boolean> | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), leftMs);
    });
    return await Promise.race([read(), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Reads a condition from fresh looks, for `waitForExpectedChange`. Each call is one look. */
export function expectedConditionReader(
  condition: ExpectedCondition,
  takeLook: () => Promise<ScreenLook>,
): () => Promise<Evidence<boolean>> {
  return async () => evaluateExpectedCondition(condition, await takeLook());
}
