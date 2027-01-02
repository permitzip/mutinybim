// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3507: "ask" and "hand over" answers,
// decided by the host from evidence, never by the model.
//
// The screen policy (`evaluateScreenPolicy` in `policy-replay.ts`) allows or
// refuses. Some steps sit between the two: a click on "Delete", a chord that
// pastes or quits, a provider's per-step safety flag, or a sign-in, licence or
// password prompt only the person may answer. This module adds, as pure types
// and functions with no screen and no model call:
//
// - `assessStep(evidence)` gives `allow | ask | hand_over | refuse`. A refusal
//   from the policy always wins. A known sign-in, licence or password prompt is
//   handed to the person. When what is on screen could not be read (main's
//   three-state `Evidence` is not `known`), no input is sent. A provider flag
//   asks. Our own rule asks for risky chords and for buttons, menu items or
//   links whose name says delete, submit or quit.
// - `readProviderFlag` reads the neutral provider flag
//   `{ action, explanation, source }` once, where it comes in.
// - `freezeStep` takes a deep, frozen copy of the step's arguments, bound to a
//   view id, with a `sha384:` digest over the canonical step. What runs after a
//   person's Yes is exactly that step, once, with no new model call.
// - `advanceSession(state, event)` is the session's state machine:
//   `running | asking | handed_over | ended`. Only a `person` event answers a
//   card or ends a hand-over, and an answer names the card it answers: the
//   session numbers each card it opens, so a late or repeated answer for an
//   earlier card changes nothing. No, a closed card or a timeout ends the
//   session without running the step. An unattended session ends with
//   `needs_person` the moment it would ask or hand over. A resume moves to a
//   new view epoch, so every earlier view is stale and the first step is a
//   look; no card opens until that look is done.
// - `mayUseScreen(state, kind)` allows looks, reads and input only while
//   running: nothing is captured or sent while a card is open or the person
//   has the screen.
//
// A hand-over also tells the driver to call the held-input ledger's `stopKey()`
// (`held-input-ledger.ts`), so nothing the agent held down stays down while the
// person types. Nothing calls this module yet: the card itself, the loop step
// and the provider mapping are later slices.

import { canonicalBytes, sha384Digest, type ContentDigest } from "@permitzip/bim-authorship";
import { z } from "zod";
import type { Evidence } from "./fail-closed-evidence";
import { INPUT_ACTIONS, type PolicyDecision, type ScreenActionKind } from "./policy-replay";

export const POLICY_ANSWERS = ["allow", "ask", "hand_over", "refuse"] as const;
export type PolicyAnswer = (typeof POLICY_ANSWERS)[number];

// ---------------------------------------------------------------------------
// 1. Provider flags
// ---------------------------------------------------------------------------

/** A provider's per-step safety flag, mapped by the provider adapter into one neutral shape. */
export interface ProviderFlag {
  readonly action: string;
  /** Text from outside. Shown as plain text only. */
  readonly explanation: string;
  readonly source: string;
}

export const MAX_FLAG_EXPLANATION_LENGTH = 2_000;

export const providerFlagSchema: z.ZodType<ProviderFlag> = z.looseObject({
  action: z.string().min(1).max(64),
  explanation: z.string().max(MAX_FLAG_EXPLANATION_LENGTH),
  source: z.string().min(1).max(64),
});

export interface ProviderFlagIssue {
  readonly path: string;
  readonly message: string;
}

export type ReadProviderFlagResult =
  | { readonly ok: true; readonly flag: ProviderFlag }
  | {
      readonly ok: false;
      readonly errorCode: "invalid_provider_flag";
      readonly message: string;
      readonly issues: readonly ProviderFlagIssue[];
    };

/** Reads a provider flag once, where it comes in. A flag that does not parse is reported, never dropped. */
export function readProviderFlag(value: unknown): ReadProviderFlagResult {
  const parsed = providerFlagSchema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.length > 0 ? issue.path.join(".") : "$",
      message: issue.message,
    }));
    return {
      ok: false,
      errorCode: "invalid_provider_flag",
      message: "the provider's safety flag is not in the expected shape",
      issues,
    };
  }
  const { action, explanation, source } = parsed.data;
  return { ok: true, flag: Object.freeze({ action, explanation, source }) };
}

// ---------------------------------------------------------------------------
// 2. Plain words for a step
// ---------------------------------------------------------------------------

export type StepLabel = "paste" | "quit" | "delete" | "submit";

const MODIFIERS: ReadonlySet<string> = new Set([
  "control", "ctrl", "meta", "cmd", "command", "alt", "option", "shift", "super", "win", "os",
]);

/**
 * What a key chord does, in plain words: a chord ending in V or Insert reads as
 * paste, Q or F4 as quit, Delete or Backspace as delete, Enter as submit. A
 * lone letter is typing, not a chord, and has no label.
 */
export function chordLabel(keys: readonly string[]): StepLabel | null {
  const names = keys.map((key) => key.trim().toLowerCase()).filter((key) => key.length > 0);
  const last = names.at(-1);
  if (last === undefined) return null;
  const modified = names.slice(0, -1).some((key) => MODIFIERS.has(key));
  if (last === "delete" || last === "del" || last === "backspace") return "delete";
  if (last === "enter" || last === "return") return "submit";
  if (!modified) return null;
  if (last === "v" || last === "insert") return "paste";
  if (last === "q" || last === "f4") return "quit";
  return null;
}

const RISKY_NAME: readonly (readonly [RegExp, StepLabel])[] = [
  [/\b(delete|remove|erase|discard)\b/i, "delete"],
  [/\b(submit|send|confirm|pay|purchase)\b/i, "submit"],
  [/\b(quit|exit)\b/i, "quit"],
];

/** A control whose accessible name says it deletes, submits or quits. The name only ever makes a step stricter. */
export function controlLabel(target: { readonly role: string; readonly name: string }): StepLabel | null {
  if (!/^(button|menuitem|link)$/i.test(target.role)) return null;
  for (const [pattern, label] of RISKY_NAME) if (pattern.test(target.name)) return label;
  return null;
}

// ---------------------------------------------------------------------------
// 3. The host's assessment
// ---------------------------------------------------------------------------

/** What is on screen, as far as the host can tell. A known protected prompt is handed to the person. */
export type ScreenKind = "ordinary" | "sign_in" | "licence" | "password";
export type HandOverReason = Exclude<ScreenKind, "ordinary"> | "person_stop" | "model_request";

export interface StepEvidence {
  /** The screen policy's decision for this step. A refusal here always wins. */
  readonly policy: PolicyDecision;
  readonly action: ScreenActionKind;
  readonly keys?: readonly string[];
  readonly target?: { readonly role: string; readonly name: string };
  readonly screen: Evidence<ScreenKind>;
  readonly providerFlag?: ProviderFlag;
}

export type AskSource = "rule" | "provider";

export type Assessment =
  | { readonly answer: "allow" }
  | { readonly answer: "ask"; readonly source: AskSource; readonly label: StepLabel | null; readonly explanation: string }
  | { readonly answer: "hand_over"; readonly reason: HandOverReason }
  | { readonly answer: "refuse"; readonly decision: PolicyDecision };

/** The refusal given when what is on screen could not be read. Same shape and reason as the policy's own. */
export const SCREEN_EVIDENCE_UNKNOWN: PolicyDecision = Object.freeze({
  outcome: "refuse",
  reason: "evidence_unknown",
  ruleId: "person_answer.screen_evidence",
});

export function assessStep(evidence: StepEvidence): Assessment {
  if (evidence.policy.outcome !== "allow") return { answer: "refuse", decision: evidence.policy };
  const screen = evidence.screen;
  if (screen.state === "known" && screen.value !== "ordinary") return { answer: "hand_over", reason: screen.value };
  const input = INPUT_ACTIONS.has(evidence.action);
  if (input && screen.state !== "known") return { answer: "refuse", decision: SCREEN_EVIDENCE_UNKNOWN };
  const label =
    (evidence.keys ? chordLabel(evidence.keys) : null) ?? (evidence.target ? controlLabel(evidence.target) : null);
  if (evidence.providerFlag) {
    return { answer: "ask", source: "provider", label, explanation: evidence.providerFlag.explanation };
  }
  if (input && label) return { answer: "ask", source: "rule", label, explanation: `this step would ${label}` };
  return { answer: "allow" };
}

// ---------------------------------------------------------------------------
// 4. The frozen step
// ---------------------------------------------------------------------------

export interface FrozenStep {
  readonly action: ScreenActionKind;
  /** A deep, frozen copy of the arguments, taken before the card opened. */
  readonly args: unknown;
  /** The view the step's target is bound to. */
  readonly viewId: string;
  readonly providerFlag: ProviderFlag | null;
  /** `sha384:` digest of the canonical step: action, arguments, view and flag. */
  readonly digest: ContentDigest;
}

/**
 * A frozen copy of plain JSON data. Anything else (a cycle, a `Date`, a
 * function, a non-finite number) throws, so it is refused rather than copied
 * loosely. `defineProperty` keeps a key named `__proto__` a plain field.
 */
function frozenCopy(value: unknown, seen: Set<object>): unknown {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) throw new TypeError("the arguments refer to themselves");
  seen.add(value);
  let out: unknown;
  if (Array.isArray(value)) {
    out = Object.freeze(value.map((item) => frozenCopy(item, seen)));
  } else {
    // A plain object from any realm: its prototype is null or an Object.prototype, whose own prototype is null.
    const proto = Object.getPrototypeOf(value) as object | null;
    if (proto !== null && Object.getPrototypeOf(proto) !== null) throw new TypeError("only plain objects can be frozen");
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      const item = (value as Record<string, unknown>)[key];
      if (item === undefined) continue;
      Object.defineProperty(copy, key, { value: frozenCopy(item, seen), enumerable: true });
    }
    out = Object.freeze(copy);
  }
  seen.delete(value);
  return out;
}

function stepDigest(
  action: ScreenActionKind,
  args: unknown,
  viewId: string,
  flag: ProviderFlag | null,
): ContentDigest {
  // canonicalBytes refuses anything that is not plain data, which is what freezing needs too.
  return sha384Digest(canonicalBytes({ action, args: args ?? null, viewId, providerFlag: flag }));
}

export type FreezeStepResult =
  | { readonly ok: true; readonly step: FrozenStep }
  | { readonly ok: false; readonly errorCode: "step_not_freezable"; readonly message: string };

/** Freezes a step. Arguments must be plain JSON data; anything else is refused rather than copied loosely. */
export function freezeStep(
  action: ScreenActionKind,
  args: unknown,
  viewId: string,
  flag: ProviderFlag | null = null,
): FreezeStepResult {
  const ownFlag = flag
    ? Object.freeze({ action: flag.action, explanation: flag.explanation, source: flag.source })
    : null;
  let copy: unknown;
  let digest: ContentDigest;
  try {
    copy = frozenCopy(args, new Set());
    digest = stepDigest(action, copy, viewId, ownFlag);
  } catch (error) {
    const message = error instanceof Error ? error.message : "not plain data";
    return { ok: false, errorCode: "step_not_freezable", message: `the step's arguments cannot be frozen: ${message}` };
  }
  return { ok: true, step: Object.freeze({ action, args: copy, viewId, providerFlag: ownFlag, digest }) };
}

/** True when the step still matches its digest. */
export function frozenStepIntact(step: FrozenStep): boolean {
  try {
    return stepDigest(step.action, step.args, step.viewId, step.providerFlag) === step.digest;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// 5. The session
// ---------------------------------------------------------------------------

export type EndReason =
  | "said_no"
  | "prompt_closed"
  | "needs_person"
  | "card_timeout"
  | "hand_over_timeout"
  | "stopped";

export interface CardShown {
  readonly step: FrozenStep;
  readonly source: AskSource;
  readonly label: StepLabel | null;
  readonly explanation: string;
  /** Digest of the screenshot the card showed. */
  readonly screenshotDigest: ContentDigest;
}

/**
 * Every state but `ended` counts the cards opened so far (`cardsOpened`). The
 * card open while `asking` is number `cardsOpened`, and only an answer naming
 * that number can answer it.
 */
export type SessionState =
  | { readonly kind: "running"; readonly epoch: number; readonly mustLookFirst: boolean; readonly cardsOpened: number }
  | { readonly kind: "asking"; readonly epoch: number; readonly card: CardShown; readonly openedAt: number; readonly cardsOpened: number }
  | { readonly kind: "handed_over"; readonly epoch: number; readonly reason: HandOverReason; readonly since: number; readonly cardsOpened: number }
  | { readonly kind: "ended"; readonly reason: EndReason };

/** Who sent an event. Only `person` can answer a card or resume. */
export type Actor = "person" | "policy" | "model" | "runner";

export type SessionEvent =
  | { readonly type: "ask"; readonly card: CardShown; readonly at: number }
  | {
      readonly type: "answer";
      readonly by: Actor;
      readonly answer: "yes" | "no";
      /** The number of the card being answered: the asking state's `cardsOpened` when it opened. */
      readonly cardNumber: number;
      readonly reason?: string;
      /** From the driver, such as `isViewTokenFresh` for the card's view. */
      readonly viewCurrent: boolean;
      readonly at: number;
    }
  | { readonly type: "prompt_closed"; readonly at: number }
  | { readonly type: "hand_over"; readonly by: Actor; readonly reason: HandOverReason; readonly at: number }
  | { readonly type: "resume"; readonly by: Actor; readonly at: number }
  | { readonly type: "looked"; readonly epoch: number; readonly at: number }
  | { readonly type: "tick"; readonly at: number }
  | { readonly type: "stop"; readonly at: number };

export type PersonTraceAnswer =
  | "yes"
  | "no"
  | "stale"
  | "closed"
  | "no_person"
  | "timeout"
  | "handed_over"
  | "stopped";

/** One trace line per card and per hand-over. Only fixed words and digests, plus the person's own reason. */
export interface PersonTraceLine {
  readonly kind: "card" | "hand_over" | "resume";
  readonly t: number;
  readonly source?: AskSource;
  readonly explanation?: string;
  readonly action?: ScreenActionKind;
  readonly viewId?: string;
  readonly stepDigest?: ContentDigest;
  readonly screenshotDigest?: ContentDigest;
  readonly answer?: PersonTraceAnswer;
  readonly reason?: string;
  readonly handedOverMs?: number;
}

export interface Transition {
  readonly state: SessionState;
  /** The frozen step to run, exactly once. Only ever set by a person's Yes on a current view. */
  readonly run?: FrozenStep;
  /** Send the provider's acknowledgement for this step. Only ever set together with `run`. */
  readonly acknowledgeProvider?: boolean;
  /** A step refused because its view went stale (`look_first`): look again, then the card is asked again. */
  readonly lookFirst?: boolean;
  /** The screen was handed to the person: release what the agent holds with the held-input ledger's `stopKey()`. */
  readonly releaseHeldInput?: boolean;
  readonly trace?: PersonTraceLine;
  /** What the model may be told. Fixed words only: a typed reason never goes back to the model. */
  readonly modelNote?: string;
  /** The event was not allowed in this state and changed nothing. */
  readonly ignored?: string;
}

export interface SessionOptions {
  /** False for unattended runs (MutinyBench): nobody can answer, so an ask ends the session. */
  readonly attended: boolean;
  readonly cardTimeoutMs: number;
  readonly handOverTimeoutMs: number;
}

export const DEFAULT_SESSION_OPTIONS: SessionOptions = Object.freeze({
  attended: true,
  cardTimeoutMs: 5 * 60_000,
  handOverTimeoutMs: 15 * 60_000,
});

/** Longest typed reason kept for the trace. */
export const MAX_NO_REASON_LENGTH = 500;

export const startSession = (): SessionState => ({ kind: "running", epoch: 0, mustLookFirst: true, cardsOpened: 0 });

const ended = (reason: EndReason, extra: Omit<Transition, "state"> = {}): Transition => ({
  state: { kind: "ended", reason },
  ...extra,
});

const cardLine = (card: CardShown, t: number, answer: PersonTraceAnswer, reason?: string): PersonTraceLine => ({
  kind: "card",
  t,
  source: card.source,
  explanation: card.explanation,
  action: card.step.action,
  viewId: card.step.viewId,
  stepDigest: card.step.digest,
  screenshotDigest: card.screenshotDigest,
  answer,
  ...(reason ? { reason } : {}),
});

function timedOut(state: SessionState, options: SessionOptions, at: number): Transition | null {
  if (state.kind === "asking" && at - state.openedAt >= options.cardTimeoutMs) {
    return ended("card_timeout", {
      trace: cardLine(state.card, at, "timeout"),
      modelNote: "nobody answered the card in time; the session ended",
    });
  }
  if (state.kind === "handed_over" && at - state.since >= options.handOverTimeoutMs) {
    return ended("hand_over_timeout", {
      trace: { kind: "resume", t: at, answer: "timeout", handedOverMs: at - state.since },
      modelNote: "the hand-over ran out of time; the session ended",
    });
  }
  return null;
}

/** The session's state machine: running, asking, handed over, ended. Pure: the caller owns the clock and the screen. */
export function advanceSession(
  state: SessionState,
  event: SessionEvent,
  options: SessionOptions = DEFAULT_SESSION_OPTIONS,
): Transition {
  if (state.kind === "ended") return { state, ignored: "the session has ended" };
  const late = timedOut(state, options, event.at);
  if (late) return late;
  if (event.type === "stop") {
    return ended("stopped", state.kind === "asking" ? { trace: cardLine(state.card, event.at, "stopped") } : {});
  }
  if (event.type === "tick") return { state };

  if (event.type === "hand_over") {
    // Anyone may ask to hand the screen over; only the person can end a hand-over.
    if (state.kind === "handed_over") return { state, ignored: "the screen is already handed over" };
    const openCard = state.kind === "asking" ? { stepDigest: state.card.step.digest } : {};
    if (!options.attended) {
      // Nobody is there to take the screen, so the session ends now rather than waiting out the hand-over.
      return ended("needs_person", {
        releaseHeldInput: true,
        trace: { kind: "hand_over", t: event.at, reason: event.reason, ...openCard, answer: "no_person" },
        modelNote: "this step needs a person and nobody is here; the session ended",
      });
    }
    return {
      state: { kind: "handed_over", epoch: state.epoch, reason: event.reason, since: event.at, cardsOpened: state.cardsOpened },
      releaseHeldInput: true,
      trace: {
        kind: "hand_over",
        t: event.at,
        reason: event.reason,
        ...(state.kind === "asking" ? { ...openCard, answer: "handed_over" as const } : {}),
      },
      modelNote: "the person has the screen",
    };
  }

  switch (state.kind) {
    case "running": {
      if (event.type === "looked") {
        return event.epoch === state.epoch
          ? { state: { ...state, mustLookFirst: false } }
          : { state, ignored: "that look is from before the hand-over" };
      }
      if (event.type !== "ask") return { state, ignored: `${event.type} is not expected while running` };
      if (state.mustLookFirst) {
        // The step was chosen from a view that may be stale: no card opens until a fresh look.
        return { state, lookFirst: true, ignored: "look first: no card opens until the screen has been looked at again" };
      }
      if (!options.attended) {
        return ended("needs_person", {
          trace: cardLine(event.card, event.at, "no_person"),
          modelNote: "this step needs a person and nobody is here; the session ended",
        });
      }
      return {
        state: { kind: "asking", epoch: state.epoch, card: event.card, openedAt: event.at, cardsOpened: state.cardsOpened + 1 },
      };
    }
    case "asking": {
      if (event.type === "prompt_closed") {
        return ended("prompt_closed", {
          trace: cardLine(state.card, event.at, "closed"),
          modelNote: "the card closed without an answer; the step did not run and the session ended",
        });
      }
      if (event.type !== "answer") return { state, ignored: `${event.type} is not expected while a card is open` };
      if (event.by !== "person") return { state, ignored: "only a person can answer the card" };
      if (event.cardNumber !== state.cardsOpened) return { state, ignored: "that answer is for another card" };
      if (event.answer === "no") {
        return ended("said_no", {
          trace: cardLine(state.card, event.at, "no", event.reason?.slice(0, MAX_NO_REASON_LENGTH)),
          modelNote: "the person said no; the step did not run and the session ended",
        });
      }
      if (!event.viewCurrent || !frozenStepIntact(state.card.step)) {
        return {
          state: { kind: "running", epoch: state.epoch, mustLookFirst: true, cardsOpened: state.cardsOpened },
          lookFirst: true,
          trace: cardLine(state.card, event.at, "stale"),
          modelNote: "the view changed while the card was open; look again",
        };
      }
      return {
        state: { kind: "running", epoch: state.epoch, mustLookFirst: false, cardsOpened: state.cardsOpened },
        run: state.card.step,
        acknowledgeProvider: state.card.step.providerFlag !== null,
        trace: cardLine(state.card, event.at, "yes"),
      };
    }
    case "handed_over": {
      if (event.type !== "resume") return { state, ignored: "nothing is read or sent while the person has the screen" };
      if (event.by !== "person") return { state, ignored: "only the person can resume" };
      return {
        state: { kind: "running", epoch: state.epoch + 1, mustLookFirst: true, cardsOpened: state.cardsOpened },
        trace: { kind: "resume", t: event.at, reason: state.reason, handedOverMs: event.at - state.since },
        modelNote: "the person gave the screen back; every earlier view is stale, so look first",
      };
    }
  }
}

export type ScreenAccessKind = "look" | "read" | "input";

export const SCREEN_ACCESS_REFUSAL_CODES = ["look_first", "handed_over", "asking", "ended"] as const;
export type ScreenAccessRefusalCode = (typeof SCREEN_ACCESS_REFUSAL_CODES)[number];

export type ScreenAccessDecision =
  | { readonly decision: "allow" }
  | { readonly decision: "refuse"; readonly code: ScreenAccessRefusalCode; readonly message: string };

/**
 * Whether the driver may take a screenshot, read the page or send input now.
 * Only a running session may; after a resume or a stale card the first step
 * must be a fresh look.
 */
export function mayUseScreen(state: SessionState, kind: ScreenAccessKind): ScreenAccessDecision {
  if (state.kind === "handed_over") return { decision: "refuse", code: "handed_over", message: "the person has the screen" };
  if (state.kind === "asking") return { decision: "refuse", code: "asking", message: "a card is open" };
  if (state.kind === "ended") return { decision: "refuse", code: "ended", message: "the session has ended" };
  if (state.mustLookFirst && kind !== "look") return { decision: "refuse", code: "look_first", message: "look first" };
  return { decision: "allow" };
}

/** A view is usable only in the epoch it was taken in: a resume makes every earlier view stale. */
export const viewIsCurrent = (state: SessionState, viewEpoch: number): boolean =>
  state.kind === "running" && state.epoch === viewEpoch;
