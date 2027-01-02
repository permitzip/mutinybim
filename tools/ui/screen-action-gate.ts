// SPDX-License-Identifier: Apache-2.0
import type { ContentDigest } from "@permitzip/bim-authorship";
import {
  indexApprovalMarkers,
  isKnownEvidence,
  parseScreenLook,
  type Evidence,
  type ApprovalMarkerPolicyResult,
} from "./fail-closed-evidence";
import { Cnsa2ContentDigestSchema, ScrollDirectionSchema, type LoopGuard, type LoopGuardAction, type ScrollDirection } from "./loop-guard";
import {
  evaluateScreenPolicy,
  INPUT_ACTIONS,
  type ActionSurface,
  type ApprovalMarkerEvidence,
  type PolicyDecision,
  type PolicyManifest,
  type ProtectedFieldEvidence,
  type ScreenActionKind,
  type TargetFacts,
} from "./policy-replay";
import { isProtectedField, type ProtectedFieldAttributes } from "./protected-fields";

/**
 * The one gate a model's reply passes before it becomes a screen action
 * (first slice of permitzip/mutinybim#3512).
 *
 * A model's reply is untrusted text. It can name a verb we do not have, a
 * target it invented or kept from an earlier look, a verb the element does not
 * offer, or a value of the wrong type. The gate checks, in this order, and
 * refuses at the first failure:
 *
 * 1. The reply is one plain object with only `verb`, `target` and `value`, and
 *    `verb` and `target` are strings (`bad_reply`).
 * 2. `verb` is an own key of a frozen, null-prototype verb table keyed by the
 *    policy's `ScreenActionKind`, so `constructor` or `toString` never match
 *    (`unknown_verb`).
 * 3. The value has the type that verb expects (`bad_value`), and no string
 *    value starts like an option (`value_starts_option`).
 * 4. `target` is a ref the latest look offered (`ref_not_offered`), not one
 *    from an earlier look (`ref_from_earlier_look`).
 * 5. That element listed the verb among its own actions (`verb_not_offered`).
 * 6. `evaluateScreenPolicy` from `policy-replay.ts` runs on our own action
 *    shape, with target facts taken from main's fail-closed evidence: the
 *    approval-marker ancestry check from `fail-closed-evidence.ts` and the
 *    protected-field classifier from `protected-fields.ts`.
 * 7. For input verbs, the session's `LoopGuard.checkBeforeAction` from
 *    `loop-guard.ts` runs on the look's screen signature.
 *
 * Each table entry builds the whole driver call itself from our own constants
 * and the node the look offered, so model text never becomes a verb, a node id,
 * a key name or an option; only a checked `type` text travels, as data.
 *
 * Every refusal has the policy's own `PolicyDecision` shape (`ruleId`
 * `gate.*`, `loop_guard.*`, or the policy's rule), so it can be written to the
 * trace like any other decision. A refusal is returned, never thrown.
 *
 * Pure and offline: no driver, screen, network or model calls. Nothing calls
 * the gate yet; agent mode and the provider translation tables are later
 * slices of #3512.
 */

export const GATE_REFUSAL_REASONS = [
  "bad_look",
  "bad_reply",
  "unknown_verb",
  "bad_value",
  "value_starts_option",
  "ref_not_offered",
  "ref_from_earlier_look",
  "verb_not_offered",
  "loop_repeat_limit",
  "loop_circling",
] as const;

export type GateRefusalReason = (typeof GATE_REFUSAL_REASONS)[number];

/** The keys a model may press. Anything else is refused; the driver receives our spelling, never the model's. */
export const SCREEN_KEYS = [
  "Enter",
  "Tab",
  "Escape",
  "Backspace",
  "Delete",
  "Space",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
] as const;

export type ScreenKey = (typeof SCREEN_KEYS)[number];

export const MAX_TYPED_LENGTH = 2_000;
export const WAIT_MILLIS = Object.freeze({ min: 100, max: 5_000 });

/** What the driver is handed. Built only by the verb table below. */
export type DriverCall =
  | { readonly verb: "look" }
  | { readonly verb: "wait"; readonly millis: number }
  | { readonly verb: "read" | "click"; readonly node: string; readonly lookId: string }
  | { readonly verb: "type"; readonly node: string; readonly lookId: string; readonly text: string }
  | { readonly verb: "key"; readonly node: string; readonly lookId: string; readonly key: ScreenKey }
  | { readonly verb: "scroll"; readonly node: string; readonly lookId: string; readonly direction: ScrollDirection };

/**
 * An element a look offers the model: a node id in that look (never shown to
 * the model), the verbs it advertises, and the field metadata the
 * protected-field classifier reads. Leaving `field` out means the field status
 * is unknown, and the policy then refuses every verb on it.
 */
export interface OfferedElement {
  readonly nodeId: string;
  readonly actions: readonly ScreenActionKind[];
  readonly field?: ProtectedFieldAttributes | undefined;
}

interface Offered {
  readonly nodeId: string;
  readonly lookId: string;
  readonly actions: readonly ScreenActionKind[];
  readonly approvalMarker: ApprovalMarkerEvidence;
  readonly protectedField: ProtectedFieldEvidence;
  readonly role?: string | undefined;
  readonly name?: string | undefined;
}

export interface GateRefusal {
  readonly ok: false;
  readonly decision: PolicyDecision;
  readonly detail: string;
}

export interface GateAdmission {
  readonly ok: true;
  readonly action: ScreenActionKind;
  readonly call: DriverCall;
  readonly decision: PolicyDecision;
  readonly targetFacts: TargetFacts;
}

export type GateDecision = GateAdmission | GateRefusal;

function refuse(reason: GateRefusalReason, ruleId: string, detail: string): GateRefusal {
  return { ok: false, decision: { outcome: "refuse", reason, ruleId }, detail };
}

type ValueCheck<V> = (value: unknown) => { readonly ok: true; readonly value: V } | GateRefusal;

interface VerbEntry<V> {
  readonly target: "element" | "none";
  readonly value: ValueCheck<V>;
  readonly build: (value: V, element: Offered | null) => DriverCall;
}

const noValue: ValueCheck<null> = (value) =>
  value === undefined ? { ok: true, value: null } : refuse("bad_value", "gate.value_type", "this verb takes no value");

function oneOf<T extends string>(list: readonly T[], what: string): ValueCheck<T> {
  return (value) => {
    if (typeof value !== "string") return refuse("bad_value", "gate.value_type", `the ${what} must be a string`);
    if (value.startsWith("-")) return refuse("value_starts_option", "gate.value_option", `the ${what} may not start with a dash`);
    const found = list.find((item) => item === value);
    return found === undefined ? refuse("bad_value", "gate.value_list", `the ${what} is not on the list`) : { ok: true, value: found };
  };
}

// C0 controls except tab and line feed, DEL, C1 controls, and the Unicode line and paragraph separators.
const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/;

const typedText: ValueCheck<string> = (value) => {
  if (typeof value !== "string") return refuse("bad_value", "gate.value_type", "the text to type must be a string");
  if (value.length === 0 || value.length > MAX_TYPED_LENGTH) {
    return refuse("bad_value", "gate.value_length", `the text to type must be 1 to ${MAX_TYPED_LENGTH} characters`);
  }
  if (value.startsWith("-")) return refuse("value_starts_option", "gate.value_option", "the text to type may not start with a dash");
  if (CONTROL_CHARS.test(value)) return refuse("bad_value", "gate.value_control", "the text to type holds control characters");
  return { ok: true, value };
};

const waitMillis: ValueCheck<number> = (value) =>
  typeof value === "number" && Number.isInteger(value) && value >= WAIT_MILLIS.min && value <= WAIT_MILLIS.max
    ? { ok: true, value }
    : refuse(
        "bad_value",
        "gate.value_range",
        `the wait must be a whole number of milliseconds from ${WAIT_MILLIS.min} to ${WAIT_MILLIS.max}`,
      );

function on(element: Offered | null): { readonly node: string; readonly lookId: string } {
  if (!element) throw new Error("an element verb was built without its element");
  return { node: element.nodeId, lookId: element.lookId };
}

function entry<V>(definition: VerbEntry<V>): VerbEntry<unknown> {
  return definition as VerbEntry<unknown>;
}

/**
 * The fixed verb table, keyed by the policy's `ScreenActionKind`. A null
 * prototype and frozen: only these own keys exist.
 */
export const VERB_TABLE: Readonly<Record<ScreenActionKind, VerbEntry<unknown>>> = Object.freeze(
  Object.assign(Object.create(null) as Record<ScreenActionKind, VerbEntry<unknown>>, {
    look: entry({ target: "none", value: noValue, build: () => ({ verb: "look" }) }),
    wait: entry({ target: "none", value: waitMillis, build: (millis) => ({ verb: "wait", millis }) }),
    read: entry({ target: "element", value: noValue, build: (_, element) => ({ verb: "read", ...on(element) }) }),
    click: entry({ target: "element", value: noValue, build: (_, element) => ({ verb: "click", ...on(element) }) }),
    type: entry({ target: "element", value: typedText, build: (text, element) => ({ verb: "type", ...on(element), text }) }),
    key: entry<ScreenKey>({
      target: "element",
      value: oneOf(SCREEN_KEYS, "key"),
      build: (key, element) => ({ verb: "key", ...on(element), key }),
    }),
    scroll: entry<ScrollDirection>({
      target: "element",
      value: oneOf(ScrollDirectionSchema.options, "direction"),
      build: (direction, element) => ({ verb: "scroll", ...on(element), direction }),
    }),
  }),
);

function isVerb(verb: string): verb is ScreenActionKind {
  return Object.prototype.hasOwnProperty.call(VERB_TABLE, verb);
}

const REPLY_KEYS: ReadonlySet<string> = new Set(["verb", "target", "value"]);

function known<T>(evidence: Evidence<T>): T | undefined {
  return isKnownEvidence(evidence) ? evidence.value : undefined;
}

function approvalEvidence(result: ApprovalMarkerPolicyResult): ApprovalMarkerEvidence {
  if (result.reason === "known_outside_approval_marker") return "known_outside";
  if (result.reason === "inside_approval_marker") return "known_inside";
  return "unknown";
}

function protectedEvidence(field: ProtectedFieldAttributes | undefined): ProtectedFieldEvidence {
  if (field === undefined) return "unknown";
  return isProtectedField(field).protected ? "known_protected" : "known_safe";
}

export type OfferResult = { readonly ok: true; readonly refs: readonly string[] } | GateRefusal;

/**
 * The refs one look offers. Each look gets a new number and its refs carry it
 * (`r<look>-<n>`), so a ref kept from an earlier look is told apart from one
 * that was never offered, and neither ever resolves.
 */
export class ScreenOffers {
  private lookNumber = 0;
  private current: {
    readonly lookNumber: number;
    readonly signature: ContentDigest;
    readonly elements: ReadonlyMap<string, Offered>;
  } | null = null;

  /**
   * Records what a fresh look offers and returns the refs to show the model, in
   * the same order. The look is checked once here with main's `ScreenLook`
   * schema; a look that fails it, or an offered node the look does not hold,
   * offers nothing and clears the previous offer.
   */
  offer(look: unknown, screenSignature: ContentDigest, elements: readonly OfferedElement[]): OfferResult {
    this.lookNumber += 1;
    this.current = null;
    const parsed = parseScreenLook(look);
    if (!parsed.success) return refuse("bad_look", "gate.look_schema", "the look does not match the screen look schema");
    const signature = Cnsa2ContentDigestSchema.safeParse(screenSignature);
    if (!signature.success) return refuse("bad_look", "gate.look_signature", "the loop guard requires a supported screen signature");
    const indexForLook = indexApprovalMarkers(parsed.data);
    const map = new Map<string, Offered>();
    const refs: string[] = [];
    for (const [index, element] of elements.entries()) {
      const node = indexForLook.node(element.nodeId);
      if (!node) return refuse("bad_look", "gate.look_node", "an offered element is not a node of the look");
      const ref = `r${this.lookNumber}-${index + 1}`;
      map.set(
        ref,
        Object.freeze({
          nodeId: node.id,
          lookId: parsed.data.lookId,
          actions: Object.freeze([...element.actions]),
          approvalMarker: approvalEvidence(indexForLook.check(node.id)),
          protectedField: protectedEvidence(element.field),
          role: known(node.role),
          name: known(node.name),
        }),
      );
      refs.push(ref);
    }
    this.current = { lookNumber: this.lookNumber, signature: screenSignature, elements: map };
    return { ok: true, refs };
  }

  /** The screen signature of the latest look, or null before the first good look. */
  signature(): ContentDigest | null {
    return this.current?.signature ?? null;
  }

  resolve(ref: string): { readonly ok: true; readonly element: Offered } | GateRefusal {
    const current = this.current;
    const found = current?.elements.get(ref);
    if (current && found) return { ok: true, element: found };
    const match = /^r(\d+)-\d+$/.exec(ref);
    if (match && Number(match[1]) < this.lookNumber) {
      return refuse("ref_from_earlier_look", "gate.ref_latest_look", "the target was offered by an earlier look; use a ref from the latest look");
    }
    return refuse("ref_not_offered", "gate.ref_offered", "the target is not a ref the latest look offered");
  }
}

interface Gated {
  readonly action: ScreenActionKind;
  readonly call: DriverCall;
  readonly element: Offered | null;
}

/** Steps 1 to 5: turns an untrusted reply into one driver call, or a refusal. Runs neither the policy nor the loop guard. */
export function gateReply(offers: ScreenOffers, reply: unknown): { readonly ok: true; readonly gated: Gated } | GateRefusal {
  if (typeof reply !== "object" || reply === null || Array.isArray(reply) || Object.getPrototypeOf(reply) !== Object.prototype) {
    return refuse("bad_reply", "gate.reply_shape", "the reply must be one object with verb, target and value");
  }
  const fields = reply as Record<string, unknown>;
  if (Object.keys(fields).some((key) => !REPLY_KEYS.has(key)) || Object.getOwnPropertySymbols(fields).length > 0) {
    return refuse("bad_reply", "gate.reply_shape", "the reply holds fields other than verb, target and value");
  }
  const { verb, target, value } = fields;
  if (typeof verb !== "string") return refuse("bad_reply", "gate.reply_shape", "the verb must be a string");
  if (target !== undefined && typeof target !== "string") return refuse("bad_reply", "gate.reply_shape", "the target must be a string");
  if (!isVerb(verb)) return refuse("unknown_verb", "gate.verb_table", "the verb is not in the verb table");
  const definition = VERB_TABLE[verb];
  const checked = definition.value(value);
  if (!checked.ok) return checked;
  if (definition.target === "none") {
    if (target !== undefined) return refuse("bad_reply", "gate.reply_shape", `${verb} takes no target`);
    return { ok: true, gated: { action: verb, call: definition.build(checked.value, null), element: null } };
  }
  if (target === undefined) return refuse("bad_reply", "gate.reply_shape", `${verb} needs a target`);
  const resolved = offers.resolve(target);
  if (!resolved.ok) return resolved;
  if (!resolved.element.actions.includes(verb)) return refuse("verb_not_offered", "gate.verb_offered", `the target does not offer ${verb}`);
  return { ok: true, gated: { action: verb, call: definition.build(checked.value, resolved.element), element: resolved.element } };
}

/** The session state the policy and loop guard need, all supplied by the caller's clock and counters. */
export interface ScreenGateContext {
  readonly offers: ScreenOffers;
  readonly manifest: PolicyManifest;
  readonly loopGuard: LoopGuard;
  readonly nowMs: number;
  /** Where the page is, as read from the driver. Unknown or absent evidence reaches the policy as no target, which it refuses. */
  readonly host: Evidence<string>;
  /** Application observed by the desktop driver. Never inferred from the page or model reply. */
  readonly app?: Evidence<string> | undefined;
  readonly surface?: ActionSurface | undefined;
  readonly stepCount?: number | undefined;
  readonly actionCount?: number | undefined;
  readonly lastActivityMs?: number | undefined;
}

function targetFactsFor(context: ScreenGateContext, element: Offered | null): TargetFacts {
  // `look` and `wait` touch no element, so there is no approval control or field to protect.
  return {
    approvalMarker: element ? element.approvalMarker : "known_outside",
    protectedField: element ? element.protectedField : "known_safe",
    host: known(context.host),
    app: context.surface === "desktop" && context.app ? known(context.app) : undefined,
    surface: context.surface,
    role: element?.role,
    marker: element?.name,
  };
}

function loopGuardAction(call: DriverCall): LoopGuardAction | null {
  switch (call.verb) {
    case "click":
      return { kind: "click", target: call.node };
    case "scroll":
      return { kind: "scroll", direction: call.direction, target: call.node };
    case "type":
    case "key":
      return { kind: call.verb, target: call.node };
    default:
      return null;
  }
}

/** The whole gate, steps 1 to 7. Only an `ok` decision may reach the driver. */
export function admitScreenAction(context: ScreenGateContext, reply: unknown): GateDecision {
  const result = gateReply(context.offers, reply);
  if (!result.ok) return result;
  const { action, call, element } = result.gated;

  const targetFacts = targetFactsFor(context, element);
  const decision = evaluateScreenPolicy(
    context.manifest,
    {
      kind: action,
      surface: context.surface,
      stepCount: context.stepCount,
      actionCount: context.actionCount,
      lastActivityMs: context.lastActivityMs,
    },
    targetFacts,
    context.nowMs,
  );
  if (decision.outcome !== "allow") return { ok: false, decision, detail: "the screen policy refused this action" };

  if (context.loopGuard.isRunEnded()) {
    return refuse("loop_circling", "loop_guard.run_ended", "the loop guard ended this run; hand control back to the person");
  }
  const guarded = INPUT_ACTIONS.has(action) ? loopGuardAction(call) : null;
  const signature = context.offers.signature();
  if (guarded && signature) {
    const check = context.loopGuard.checkBeforeAction({ screenSignature: signature, action: guarded });
    if (check.decision === "refuse") return refuse("loop_repeat_limit", "loop_guard.repeat_limit", check.message);
    if (check.decision === "end_run") return refuse("loop_circling", "loop_guard.circling", check.message);
  }

  return { ok: true, action, call, decision, targetFacts };
}

/** Runs the gate and calls the driver only when every step passed. A refusal is returned, never thrown. */
export async function runScreenAction<T>(
  context: ScreenGateContext,
  reply: unknown,
  driver: (call: DriverCall) => Promise<T>,
): Promise<{ readonly ok: true; readonly result: T; readonly admission: GateAdmission } | GateRefusal> {
  const admission = admitScreenAction(context, reply);
  if (!admission.ok) return admission;
  return { ok: true, result: await driver(admission.call), admission };
}
