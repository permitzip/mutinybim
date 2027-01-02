// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3511: each way of doing an action
// declares what it does to the person's own desktop, and none of it is
// allowed by default.
//
// The session mode (`policy-replay.ts`) says which pages and apps may be
// touched. This says what an action may do to the desktop the person keeps
// working on while a session runs: bring a window to the front, move the real
// pointer, or overwrite the clipboard. It is checked before dispatch,
// separately from the mode.
//
// Core invariants:
// - The effect list is fixed: `takes_focus`, `moves_pointer`,
//   `writes_clipboard`. Each delivery method of each verb declares its effects
//   in a frozen table. Observing, accessibility actions and setting a value
//   have none; the pointer, keystrokes and a clipboard paste do. Hover and drag
//   have only a pointer method.
// - Declaring a verb does not allow it: `evaluateScreenPolicy` still decides by
//   mode, and it does not know hover or drag yet.
// - The session setting is background unless foreground is asked for by name.
//   Background allows no effect. Foreground allows the declared effects. The
//   setting is checked with a strict schema where it comes in (an unknown key
//   or value is refused, never read as either setting) and is frozen, so
//   nothing can turn foreground on later.
// - Every refusal names each refused effect, in `refusedEffects` and in its
//   detail, and nothing is sent.
// - One method per action, effect-free first, sent once. A failed background
//   method is never retried another way: `dispatchOnce` calls the driver once,
//   and `checkMethodSwap` refuses a later attempt on the same target by a
//   method with effects the failed one did not have. A refusal goes back to
//   the person as main's `policy_refused` action result, so `verdictFor` stops
//   and `evaluateNextStep` locks the delivery method from then on.
//
// Pure: nothing here reads the screen or sends input. A driver names the
// methods it can offer and sends the chosen one itself. Verbs are
// `action-retry-safety.ts`'s `ACTION_VERBS` plus hover and drag, and the
// chosen method is carried as that module's `ComputerUseAction.deliveryMethod`.

import { z } from "zod";
import {
  ACTION_VERBS,
  makeDisposition,
  verdictFor,
  type ActionResult,
  type ActionVerb,
  type ComputerUseAction,
} from "./action-retry-safety";

// ---------------------------------------------------------------------------
// 1. Closed lists and the declaration table
// ---------------------------------------------------------------------------

/** The fixed effect list. A method may declare any of these; nothing else is an effect. */
export const ACTION_EFFECTS = ["takes_focus", "moves_pointer", "writes_clipboard"] as const;
export type ActionEffect = (typeof ACTION_EFFECTS)[number];

/** How an action reaches its target, as `ComputerUseAction.deliveryMethod`. The first three have no effects. */
export const DELIVERY_METHODS = ["observe", "accessibility_action", "set_value", "pointer", "keyboard", "clipboard"] as const;
export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];

/** The verbs with declared effects: the policy's actions plus hover and drag, which only a real pointer can do. */
export const EFFECT_VERBS = [...ACTION_VERBS, "hover", "drag"] as const;
export type EffectVerb = ActionVerb | "hover" | "drag";

export const EFFECT_REFUSAL_REASONS = ["effect_not_allowed", "unknown_action", "method_not_allowed", "method_swap_refused"] as const;
export type EffectRefusalReason = (typeof EFFECT_REFUSAL_REASONS)[number];

type Declarations = Readonly<Record<EffectVerb, Readonly<Partial<Record<DeliveryMethod, readonly ActionEffect[]>>>>>;

/**
 * Each verb's methods in order of preference, with each method's effects. Effect-free methods come first, so a method
 * with effects is chosen only when no effect-free one is offered.
 */
export const EFFECT_DECLARATIONS: Declarations = deepFreeze({
  look: { observe: [] },
  read: { observe: [] },
  wait: { observe: [] },
  click: { accessibility_action: [], pointer: ["takes_focus", "moves_pointer"] },
  type: { set_value: [], keyboard: ["takes_focus"], clipboard: ["takes_focus", "writes_clipboard"] },
  key: { keyboard: ["takes_focus"] },
  scroll: { accessibility_action: [], pointer: ["moves_pointer"] },
  hover: { pointer: ["moves_pointer"] },
  drag: { pointer: ["takes_focus", "moves_pointer"] },
});

// ---------------------------------------------------------------------------
// 2. The session setting
// ---------------------------------------------------------------------------

export const INPUT_SETTINGS = ["background", "foreground"] as const;
export type InputSetting = (typeof INPUT_SETTINGS)[number];

export interface EffectSetting {
  readonly input: InputSetting;
  /** The effects this session allows. Empty in background. */
  readonly allowed: readonly ActionEffect[];
}

/** Strict on purpose: a field such as `allowed` or `foreground: true` fails instead of being dropped. */
export const effectSettingInputSchema = z.strictObject({ input: z.enum(INPUT_SETTINGS).optional() });

export interface EffectSettingIssue {
  readonly path: string;
  readonly message: string;
}

export type CreateEffectSettingResult =
  | { readonly ok: true; readonly setting: EffectSetting }
  | { readonly ok: false; readonly errorCode: "INVALID_EFFECT_SETTING"; readonly message: string; readonly issues: readonly EffectSettingIssue[] };

/** The session's frozen setting. Nothing given means background; foreground must be asked for by name. */
export function createEffectSetting(input: unknown = {}): CreateEffectSettingResult {
  const parsed = effectSettingInputSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({ path: issue.path.length > 0 ? issue.path.join(".") : "$", message: issue.message }));
    return {
      ok: false,
      errorCode: "INVALID_EFFECT_SETTING",
      message: `The input setting must be { input: "background" } or { input: "foreground" } and nothing else: ${issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`,
      issues,
    };
  }
  const chosen = parsed.data.input ?? "background";
  const allowed: readonly ActionEffect[] = Object.freeze(chosen === "foreground" ? [...ACTION_EFFECTS] : []);
  return { ok: true, setting: Object.freeze({ input: chosen, allowed }) };
}

// ---------------------------------------------------------------------------
// 3. Checking one method, and choosing one
// ---------------------------------------------------------------------------

export type EffectDecision =
  | {
      readonly outcome: "allow";
      readonly reason: "allowed";
      readonly ruleId: string;
      readonly verb: EffectVerb;
      readonly method: DeliveryMethod;
      readonly effects: readonly ActionEffect[];
    }
  | EffectRefusal;

export interface EffectRefusal {
  readonly outcome: "refuse";
  readonly reason: EffectRefusalReason;
  readonly ruleId: string;
  readonly detail: string;
  /** Every effect that was refused. Present for `effect_not_allowed` and `method_swap_refused`. */
  readonly refusedEffects?: readonly ActionEffect[];
}

const EFFECT_WORDS: Readonly<Record<ActionEffect, string>> = {
  takes_focus: "take focus",
  moves_pointer: "move the pointer",
  writes_clipboard: "write the clipboard",
};

const describeEffects = (effects: readonly ActionEffect[]): string =>
  effects.map((effect) => `${EFFECT_WORDS[effect]} (${effect})`).join(" and ");

const refuse = (reason: EffectRefusalReason, ruleId: string, detail: string, refusedEffects?: readonly ActionEffect[]): EffectRefusal =>
  refusedEffects === undefined
    ? { outcome: "refuse", reason, ruleId, detail }
    : { outcome: "refuse", reason, ruleId, detail, refusedEffects: Object.freeze([...refusedEffects]) };

const isVerb = (value: unknown): value is EffectVerb => typeof value === "string" && (EFFECT_VERBS as readonly string[]).includes(value);
const isMethod = (value: unknown): value is DeliveryMethod => typeof value === "string" && (DELIVERY_METHODS as readonly string[]).includes(value);

/** The declared effects of one verb's method, or undefined when the verb has no such method. */
export function declaredEffects(verb: unknown, method: unknown): readonly ActionEffect[] | undefined {
  return isVerb(verb) && isMethod(method) ? EFFECT_DECLARATIONS[verb][method] : undefined;
}

/** Checks one named method for a verb against the setting. Both come from the caller, so both are checked. */
export function checkEffects(setting: EffectSetting, verb: unknown, method: unknown): EffectDecision {
  if (!isVerb(verb)) return refuse("unknown_action", "effects.unknown_verb", "The action is not one with declared effects.");
  if (!isMethod(method)) return refuse("method_not_allowed", "effects.unknown_method", "The delivery method is not one with declared effects.");
  const effects = EFFECT_DECLARATIONS[verb][method];
  if (!effects) return refuse("method_not_allowed", "effects.method_not_declared", `${verb} has no declared ${method} method.`);
  const refused = effects.filter((effect) => !setting.allowed.includes(effect));
  if (refused.length > 0) {
    return refuse(
      "effect_not_allowed",
      `effects.${setting.input}`,
      `${verb} by ${method} would ${describeEffects(refused)}, which the ${setting.input} setting does not allow. Nothing was sent.`,
      refused,
    );
  }
  return { outcome: "allow", reason: "allowed", ruleId: `effects.${setting.input}`, verb, method, effects };
}

/**
 * Chooses the one method to use from those the driver offers, in declaration order. A method with effects is chosen
 * only when the setting allows all of them and no effect-free method is offered. When nothing fits, the refusal names
 * the effects of the first offered method that stood in the way.
 */
export function chooseMethod(setting: EffectSetting, verb: unknown, offered: readonly unknown[]): EffectDecision {
  if (!isVerb(verb)) return refuse("unknown_action", "effects.unknown_verb", "The action is not one with declared effects.");
  let firstRefusal: EffectRefusal | undefined;
  for (const method of Object.keys(EFFECT_DECLARATIONS[verb]) as DeliveryMethod[]) {
    if (!offered.includes(method)) continue;
    const decision = checkEffects(setting, verb, method);
    if (decision.outcome === "allow") return decision;
    if (decision.reason === "effect_not_allowed") firstRefusal ??= decision;
  }
  return firstRefusal ?? refuse("method_not_allowed", "effects.none_offered", `The driver offers no declared way to ${verb}.`);
}

// ---------------------------------------------------------------------------
// 4. Dispatching once, and refusing a swap after a failure
// ---------------------------------------------------------------------------

/** The refusal as main's action result: nothing delivered, so `verdictFor` stops and asks the person. */
export function effectRefusalResult(action: ComputerUseAction, refusal: EffectRefusal): ActionResult {
  const { text, ...rest } = action;
  const requestedChars = rest.requestedChars ?? (text !== undefined ? text.length : undefined);
  return {
    action: { ...rest, ...(requestedChars !== undefined ? { requestedChars } : {}) },
    disposition: makeDisposition("not_delivered"),
    outcome: "policy_refused",
    policyRefusalCode: refusal.reason,
    detail: refusal.detail,
  };
}

/**
 * Chooses a method for `action` and sends it once with `deliveryMethod` set. The driver's result comes back as it is,
 * failure included: no other method is tried, so a failed accessibility click is never turned into a pointer click.
 * A refused choice sends nothing. Raw typed text never reaches a refusal.
 */
export async function dispatchOnce(
  setting: EffectSetting,
  action: ComputerUseAction,
  offered: readonly unknown[],
  send: (action: ComputerUseAction) => Promise<ActionResult>,
): Promise<ActionResult> {
  const decision = chooseMethod(setting, action.verb, offered);
  if (decision.outcome === "refuse") return effectRefusalResult(action, decision);
  return send({ ...action, deliveryMethod: decision.method });
}

/**
 * The target's stable identity, the same way `action-retry-safety.ts` matches targets: its ID when it has one, else its
 * label trimmed, lower-cased and with runs of spaces collapsed. A fresh look that relabels the same element keeps the key.
 */
const targetKey = (action: ComputerUseAction): string | undefined => {
  const target = action.target;
  if (target === undefined) return undefined;
  const id = target.id?.trim();
  if (id !== undefined && id.length > 0) return `id:${id}`;
  const label = target.label.trim().toLowerCase().replace(/\s+/g, " ");
  return label.length > 0 ? `label:${label}` : undefined;
};

/**
 * Refuses trying the same verb on the same target again by a method with effects the last attempt's method did not
 * have, unless the host verified that attempt as done (`verdictFor` says `done`). A confirmed outcome the host could not
 * verify, such as `delivered_unverified` or partial typing, still counts as not done. This stops a driver or model from
 * answering a failed background method with a foreground one, even in foreground: the failure goes back to the person
 * instead. Moving to a method with fewer effects is allowed, and so is anything after a verified result.
 */
export function checkMethodSwap(history: readonly ActionResult[], nextAction: ComputerUseAction): EffectRefusal | undefined {
  const key = targetKey(nextAction);
  if (key === undefined) return undefined;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const step = history[i];
    if (!step || step.action.verb !== nextAction.verb || targetKey(step.action) !== key) continue;
    if (verdictFor(step).verdict === "done") return undefined;
    const before = declaredEffects(step.action.verb, step.action.deliveryMethod);
    const after = declaredEffects(nextAction.verb, nextAction.deliveryMethod);
    if (before === undefined || after === undefined) return undefined;
    const added = after.filter((effect) => !before.includes(effect));
    if (added.length === 0) return undefined;
    return refuse(
      "method_swap_refused",
      "effects.no_fallback",
      `${nextAction.verb} by ${nextAction.deliveryMethod ?? "default"} after ${step.action.deliveryMethod ?? "default"} did not succeed would add ${describeEffects(added)}. A failed method is not retried another way; ask the person.`,
      added,
    );
  }
  return undefined;
}

function deepFreeze<T extends object>(value: T): T {
  for (const inner of Object.values(value)) if (inner && typeof inner === "object" && !Object.isFrozen(inner)) deepFreeze(inner as object);
  return Object.freeze(value);
}
