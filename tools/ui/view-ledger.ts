// SPDX-License-Identifier: Apache-2.0
//
// Part of permitzip/mutinybim#3505: a view is spent only when its request is
// sent, and requests on one target run one at a time.
//
// `cdp-browser-driver.ts` already gives every look a view token and makes it
// stale when the page navigates or a popup opens (`isViewTokenFresh`), and
// `click-reachability.ts` refuses a click whose capture is not the look's
// (`stale_look`). Neither says what happens to a view when the agent's own
// action is sent, which is what this ledger adds:
//
// - A look returns a view id for one target: one browser page or one desktop
//   process. Each target keeps a counter.
// - `begin(view, check)` admits one request. The view must be known, not
//   expired and current, and the caller's `check` (verb, ref, policy, the
//   driver's own freshness) must pass. If any of that fails, the ledger is
//   left exactly as it was and the view stays usable, so a typo never burns a
//   view. Only a request that passes raises the counter, and it does so before
//   any input is sent, so after a crash mid-send every request on the old view
//   is stale.
// - While a send runs, the target refuses new requests and new looks as
//   `target_busy`. Once `finish(ticket)` ends the send, a request on the old
//   view is refused as `view_stale`, and `finish` returns the view of the look
//   the driver takes afterwards.
// - `parseTargetRef` reads `<view id>:<n>` and refuses a bare number.
//   `viewOfRequest` refuses a pixel action without a view id, so nothing runs on
//   raw coordinates, and refuses a ref whose view differs from the one quoted.
//
// Every refusal here is `not_delivered`: nothing was sent, so the loop takes a
// new look and never guesses. Each refusal names the `ActionOutcome` that
// `verdictFor` in `action-retry-safety.ts` turns into the host's verdict.
//
// Pure bookkeeping in memory: it sends nothing, reads no screen and names no
// DevTools method. Nothing calls it yet; a driver asks it before each dispatch.

import { randomBytes } from "node:crypto";
import type { ActionOutcome } from "./action-retry-safety";

// ---------------------------------------------------------------------------
// 1. Closed enumerations and ids
// ---------------------------------------------------------------------------

export const VIEW_REFUSAL_CODES = [
  "view_required",
  "bad_target_ref",
  "view_unknown",
  "view_expired",
  "view_stale",
  "target_busy",
] as const;
export type ViewRefusalCode = (typeof VIEW_REFUSAL_CODES)[number];

/** The outcome each refusal reports to `verdictFor`: a view problem asks for a new look; a malformed request stops. */
const OUTCOME_FOR_CODE: Readonly<Record<ViewRefusalCode, ActionOutcome>> = Object.freeze({
  view_required: "driver_refused",
  bad_target_ref: "driver_refused",
  view_unknown: "stale_target",
  view_expired: "stale_target",
  view_stale: "stale_target",
  target_busy: "stale_target",
});

export type ViewId = `view_${string}_${string}`;

const VIEW_ID = /^view_[0-9a-f]{16}_[0-9a-f]{8}$/;
const TARGET_REF = /^(view_[0-9a-f]{16}_[0-9a-f]{8}):([1-9][0-9]{0,5})$/;

/** Longest target key accepted, such as `page:<targetId>` or `process:<pid>:<start time>`. */
export const MAX_TARGET_KEY_LENGTH = 256;

export const DEFAULT_VIEW_TTL_MS = 60_000;
export const DEFAULT_REMEMBER_EXPIRED = 1024;

// ---------------------------------------------------------------------------
// 2. Results
// ---------------------------------------------------------------------------

export interface ViewRefusal {
  readonly decision: "refuse";
  readonly code: ViewRefusalCode;
  readonly message: string;
  /** Nothing was sent. */
  readonly delivery: "not_delivered";
  readonly outcome: ActionOutcome;
}

/** The caller's own check refused the request. Its refusal is passed through unchanged. */
export interface ViewRequestRefusal<R> {
  readonly decision: "refuse";
  readonly code: "request_refused";
  readonly refusal: R;
  readonly delivery: "not_delivered";
}

/** What the caller's check returns: pass with a value for the driver, or a refusal of its own. */
export type ViewCheckResult<T, R> =
  | { readonly pass: true; readonly value: T }
  | { readonly pass: false; readonly refusal: R };

export interface ViewTicket<T> {
  readonly target: string;
  /** The target's counter after this send was admitted. */
  readonly counter: number;
  /** Whatever the caller's check returned for the request. */
  readonly value: T;
}

export type ViewLookResult = { readonly decision: "allow"; readonly view: ViewId } | ViewRefusal;

export type ViewBeginResult<T, R> =
  | { readonly decision: "allow"; readonly ticket: ViewTicket<T> }
  | ViewRefusal
  | ViewRequestRefusal<R>;

export interface TargetRef {
  readonly view: ViewId;
  /** The element's number within that view's look, from 1. */
  readonly index: number;
}

export interface ViewLedgerOptions {
  readonly ttlMs?: number;
  /** How many expired ids are remembered, so a late request hears "expired" rather than "unknown". */
  readonly rememberExpired?: number;
  readonly now?: () => number;
}

export interface ViewLedger {
  /** Records a look at `target` and returns its view id. Refused while a send on the target is still running. */
  look(target: string): ViewLookResult;
  /**
   * Admits one request on `view`. The view must be known, fresh and current, and
   * `check` must pass; only then does the target's counter rise. Every refusal
   * leaves the ledger as it was, so a refused request never spends the view.
   * `check` is not called for a view that is already unusable.
   */
  begin<T, R>(view: unknown, check: (target: string) => ViewCheckResult<T, R>): ViewBeginResult<T, R>;
  /**
   * Ends the send that `ticket` admitted, whatever its result, and returns the
   * view of the look taken after it. The driver calls it in a `finally`; until
   * then every request and look on the target is refused as busy.
   */
  finish(ticket: ViewTicket<unknown>): ViewLookResult;
  /** True while a send on `target` has been admitted and not finished. */
  isBusy(target: string): boolean;
}

function refuse(code: ViewRefusalCode, message: string): ViewRefusal {
  return Object.freeze({ decision: "refuse", code, message, delivery: "not_delivered", outcome: OUTCOME_FOR_CODE[code] });
}

const BUSY_MESSAGE = "an action on this target is still being sent; wait for its result";
const VIEW_REQUIRED_MESSAGE = "the action must quote the view id of a look";
const BAD_REF_MESSAGE = "a target is a ref like <view id>:<n>, never a bare number";

// ---------------------------------------------------------------------------
// 3. The ledger
// ---------------------------------------------------------------------------

interface ViewEntry {
  readonly target: string;
  readonly counter: number;
  readonly expiresAt: number;
}

interface TargetState {
  counter: number;
  /** The ticket this ledger issued for the send now running, or null. Matched by identity, so a ticket from another ledger never ends it. */
  active: ViewTicket<unknown> | null;
}

export function createViewLedger(options: ViewLedgerOptions = {}): ViewLedger {
  const ttl = options.ttlMs ?? DEFAULT_VIEW_TTL_MS;
  const remember = options.rememberExpired ?? DEFAULT_REMEMBER_EXPIRED;
  const now = options.now ?? Date.now;
  if (!Number.isFinite(ttl) || ttl <= 0) throw new RangeError("ttlMs must be a positive number");
  if (!Number.isInteger(remember) || remember < 0) throw new RangeError("rememberExpired must be a whole number");

  const views = new Map<ViewId, ViewEntry>();
  const targets = new Map<string, TargetState>();
  const expired: ViewId[] = [];
  // Ids from another ledger (another session, or this one after a restart) are never known here.
  const namespace = randomBytes(8).toString("hex");
  let sequence = 0;

  const targetState = (target: string): TargetState => {
    let state = targets.get(target);
    if (!state) {
      state = { counter: 0, active: null };
      targets.set(target, state);
    }
    return state;
  };

  const sweep = (): void => {
    const at = now();
    for (const [id, entry] of views) {
      if (entry.expiresAt > at) continue;
      views.delete(id);
      expired.push(id);
    }
    while (expired.length > remember) expired.shift();
  };

  const mint = (target: string, counter: number): ViewId => {
    sweep();
    sequence += 1;
    const id: ViewId = `view_${namespace}_${sequence.toString(16).padStart(8, "0")}`;
    views.set(id, { target, counter, expiresAt: now() + ttl });
    return id;
  };

  const current = (view: unknown): { readonly entry: ViewEntry } | ViewRefusal => {
    if (typeof view !== "string" || !VIEW_ID.test(view)) return refuse("view_required", VIEW_REQUIRED_MESSAGE);
    sweep();
    const id = view as ViewId;
    const entry = views.get(id);
    if (!entry) {
      return expired.includes(id)
        ? refuse("view_expired", "the view is too old; look again")
        : refuse("view_unknown", "no such view; look again");
    }
    const state = targetState(entry.target);
    if (state.active) return refuse("target_busy", BUSY_MESSAGE);
    if (state.counter !== entry.counter) {
      return refuse("view_stale", "another action ran on this target since the view; look again");
    }
    return { entry };
  };

  return {
    look(target: string): ViewLookResult {
      if (typeof target !== "string" || target.length === 0 || target.length > MAX_TARGET_KEY_LENGTH) {
        return refuse("bad_target_ref", "a look needs a target key");
      }
      const state = targetState(target);
      if (state.active) return refuse("target_busy", BUSY_MESSAGE);
      return Object.freeze({ decision: "allow", view: mint(target, state.counter) });
    },

    begin<T, R>(view: unknown, check: (target: string) => ViewCheckResult<T, R>): ViewBeginResult<T, R> {
      const found = current(view);
      if ("decision" in found) return found;
      const checked = check(found.entry.target);
      if (!checked.pass) {
        return Object.freeze({ decision: "refuse", code: "request_refused", refusal: checked.refusal, delivery: "not_delivered" });
      }
      // The check may have looked or sent on this target itself; re-read before spending.
      const again = current(view);
      if ("decision" in again) return again;
      const state = targetState(found.entry.target);
      state.counter += 1;
      const ticket: ViewTicket<T> = Object.freeze({ target: found.entry.target, counter: state.counter, value: checked.value });
      state.active = ticket;
      return Object.freeze({ decision: "allow", ticket });
    },

    finish(ticket: ViewTicket<unknown>): ViewLookResult {
      const state = targets.get(ticket.target);
      // Only the very ticket this ledger issued ends the send: an equal-looking ticket from another ledger does not.
      if (!state || state.active === null || state.active !== ticket) {
        return refuse("view_stale", "this send was already finished");
      }
      state.active = null;
      return Object.freeze({ decision: "allow", view: mint(ticket.target, state.counter) });
    },

    isBusy(target: string): boolean {
      return (targets.get(target)?.active ?? null) !== null;
    },
  };
}

// ---------------------------------------------------------------------------
// 4. Target refs and the view id rule
// ---------------------------------------------------------------------------

/** Reads a target ref, `<view id>:<n>`. A bare number, or a ref without its view, is refused. */
export function parseTargetRef(value: unknown): { readonly decision: "allow"; readonly ref: TargetRef } | ViewRefusal {
  if (typeof value !== "string") return refuse("bad_target_ref", BAD_REF_MESSAGE);
  const match = TARGET_REF.exec(value);
  if (!match) return refuse("bad_target_ref", BAD_REF_MESSAGE);
  return Object.freeze({ decision: "allow", ref: Object.freeze({ view: match[1] as ViewId, index: Number(match[2]) }) });
}

/**
 * The view an action request is based on. A pixel action (one with `x` or `y`)
 * needs `view`, even when it also names a `target`; a ref action takes its view from `target`; if both are given
 * they must agree. A request with neither is refused, never run on raw
 * coordinates.
 */
export function viewOfRequest(
  request: unknown,
): { readonly decision: "allow"; readonly view: ViewId; readonly ref: TargetRef | null } | ViewRefusal {
  if (typeof request !== "object" || request === null || Array.isArray(request)) {
    return refuse("view_required", VIEW_REQUIRED_MESSAGE);
  }
  const { view, target, x, y } = request as {
    readonly view?: unknown;
    readonly target?: unknown;
    readonly x?: unknown;
    readonly y?: unknown;
  };
  // Coordinates always need the view they were read from, even beside a target ref.
  const pixel = x !== undefined || y !== undefined;
  let ref: TargetRef | null = null;
  if (target !== undefined) {
    const parsed = parseTargetRef(target);
    if (parsed.decision === "refuse") return parsed;
    ref = parsed.ref;
  }
  if (view === undefined) {
    if (ref && !pixel) return Object.freeze({ decision: "allow", view: ref.view, ref });
    return refuse("view_required", VIEW_REQUIRED_MESSAGE);
  }
  if (typeof view !== "string" || !VIEW_ID.test(view)) return refuse("view_required", VIEW_REQUIRED_MESSAGE);
  if (ref && ref.view !== view) return refuse("bad_target_ref", "the target belongs to a different view");
  return Object.freeze({ decision: "allow", view: view as ViewId, ref });
}
