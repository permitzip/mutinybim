/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
import {
  ACTION_EFFECTS,
  checkEffects,
  checkMethodSwap,
  chooseMethod,
  createEffectSetting,
  DELIVERY_METHODS,
  dispatchOnce,
  EFFECT_DECLARATIONS,
  EFFECT_VERBS,
  type EffectDecision,
  type EffectSetting,
} from "../action-effects";
import {
  ACTION_VERBS,
  evaluateNextStep,
  makeDisposition,
  verdictFor,
  type ActionResult,
  type ComputerUseAction,
} from "../action-retry-safety";

function setting(input?: unknown): EffectSetting {
  const made = createEffectSetting(input);
  if (!made.ok) throw new Error(made.message);
  return made.setting;
}
const background = setting();
const foreground = setting({ input: "foreground" });
const reason = (decision: EffectDecision) => (decision.outcome === "allow" ? "allowed" : decision.reason);
const refused = (decision: EffectDecision) => (decision.outcome === "refuse" ? decision.refusedEffects : undefined);
const detail = (decision: EffectDecision) => (decision.outcome === "refuse" ? decision.detail : "");

const saveButton = { id: "save", label: "Save" };
const clickSave: ComputerUseAction = { verb: "click", target: saveButton };

function result(action: ComputerUseAction, outcome: ActionResult["outcome"], delivery: Parameters<typeof makeDisposition>[0]): ActionResult {
  return { action, outcome, disposition: makeDisposition(delivery) };
}

describe("effect declarations (#3511)", () => {
  it("declares every policy verb, plus hover and drag", () => {
    for (const verb of ACTION_VERBS) expect(Object.keys(EFFECT_DECLARATIONS)).toContain(verb);
    expect(Object.keys(EFFECT_DECLARATIONS).sort()).toEqual([...EFFECT_VERBS].sort());
  });

  it("uses only the fixed effect list and the known methods", () => {
    for (const methods of Object.values(EFFECT_DECLARATIONS)) {
      for (const [method, effects] of Object.entries(methods)) {
        expect(DELIVERY_METHODS).toContain(method);
        for (const effect of effects ?? []) expect(ACTION_EFFECTS).toContain(effect);
      }
    }
  });

  it("keeps observing, accessibility actions and set value free of effects", () => {
    for (const methods of Object.values(EFFECT_DECLARATIONS)) {
      for (const method of ["observe", "accessibility_action", "set_value"] as const) {
        if (methods[method]) expect(methods[method]).toEqual([]);
      }
    }
  });

  it("is frozen, so no caller can relax a declaration", () => {
    expect(Object.isFrozen(EFFECT_DECLARATIONS)).toBe(true);
    expect(Object.isFrozen(EFFECT_DECLARATIONS.hover)).toBe(true);
    expect(Object.isFrozen(EFFECT_DECLARATIONS.hover.pointer)).toBe(true);
  });
});

describe("the session setting", () => {
  it("is background by default and allows no effect", () => {
    expect(background).toEqual({ input: "background", allowed: [] });
    expect(setting({ input: "background" })).toEqual(background);
  });

  it("allows the declared effects only when foreground is asked for by name", () => {
    expect(foreground.input).toBe("foreground");
    expect([...foreground.allowed].sort()).toEqual([...ACTION_EFFECTS].sort());
  });

  it("refuses anything else rather than guessing a setting", () => {
    for (const input of [{ input: "Foreground" }, { input: true }, { input: "foreground", allowed: ["moves_pointer"] }, { foreground: true }, "foreground", null]) {
      const made = createEffectSetting(input);
      expect(made.ok).toBe(false);
      if (!made.ok) expect(made.errorCode).toBe("INVALID_EFFECT_SETTING");
    }
  });

  it("is frozen from the start, so nothing can turn foreground on later", () => {
    expect(Object.isFrozen(background) && Object.isFrozen(background.allowed)).toBe(true);
    expect(() => (background.allowed as string[]).push("moves_pointer")).toThrow();
    expect(reason(checkEffects(background, "hover", "pointer"))).toBe("effect_not_allowed");
  });
});

describe("checking effects before dispatch", () => {
  it("passes a click through an accessibility action in background", () => {
    expect(checkEffects(background, "click", "accessibility_action")).toMatchObject({ outcome: "allow", method: "accessibility_action", effects: [] });
  });

  it("refuses a hover in background and passes it in foreground", () => {
    const decision = checkEffects(background, "hover", "pointer");
    expect(reason(decision)).toBe("effect_not_allowed");
    expect(refused(decision)).toEqual(["moves_pointer"]);
    expect(detail(decision)).toContain("Nothing was sent");
    expect(checkEffects(foreground, "hover", "pointer")).toMatchObject({ outcome: "allow", effects: ["moves_pointer"] });
  });

  it("refuses a clipboard write unless foreground", () => {
    const decision = checkEffects(background, "type", "clipboard");
    expect(reason(decision)).toBe("effect_not_allowed");
    expect(refused(decision)).toEqual(["takes_focus", "writes_clipboard"]);
    expect(detail(decision)).toContain("writes_clipboard");
    expect(checkEffects(foreground, "type", "clipboard").outcome).toBe("allow");
    expect(checkEffects(background, "type", "set_value").outcome).toBe("allow");
  });

  it("names every refused effect in every refusal", () => {
    for (const verb of EFFECT_VERBS) {
      for (const [method, effects] of Object.entries(EFFECT_DECLARATIONS[verb])) {
        const decision = checkEffects(background, verb, method);
        if (effects && effects.length > 0) {
          expect(refused(decision)).toEqual(effects);
          for (const effect of effects) expect(detail(decision)).toContain(effect);
        } else {
          expect(decision.outcome).toBe("allow");
        }
      }
    }
  });

  it("refuses a verb or method it does not know, and a method a verb does not have", () => {
    for (const verb of ["Hover", "shell", "", null, 3, undefined]) expect(reason(checkEffects(foreground, verb, "pointer"))).toBe("unknown_action");
    for (const method of ["Pointer", "physical", "", null]) expect(reason(checkEffects(foreground, "click", method))).toBe("method_not_allowed");
    expect(reason(checkEffects(foreground, "hover", "accessibility_action"))).toBe("method_not_allowed");
    expect(reason(checkEffects(foreground, "look", "pointer"))).toBe("method_not_allowed");
  });
});

describe("choosing one method", () => {
  it("prefers the effect-free method even in foreground", () => {
    expect(chooseMethod(foreground, "click", ["pointer", "accessibility_action"])).toMatchObject({ method: "accessibility_action" });
  });

  it("does not fall back to the pointer in background when the accessibility path is missing", () => {
    const decision = chooseMethod(background, "click", ["pointer"]);
    expect(reason(decision)).toBe("effect_not_allowed");
    expect(refused(decision)).toEqual(["takes_focus", "moves_pointer"]);
    expect(chooseMethod(foreground, "click", ["pointer"])).toMatchObject({ method: "pointer" });
  });

  it("refuses when the driver offers no declared method", () => {
    expect(reason(chooseMethod(foreground, "hover", ["accessibility_action"]))).toBe("method_not_allowed");
    expect(reason(chooseMethod(foreground, "click", []))).toBe("method_not_allowed");
    expect(reason(chooseMethod(foreground, "eval", ["observe"]))).toBe("unknown_action");
  });
});

describe("dispatching once", () => {
  function driver(outcome: (action: ComputerUseAction) => ActionResult) {
    const sent: ComputerUseAction[] = [];
    const send = async (action: ComputerUseAction): Promise<ActionResult> => {
      sent.push(action);
      return outcome(action);
    };
    return { sent, send };
  }

  it("never retries a failed background click as a pointer click", async () => {
    const fake = driver((action) => result(action, "driver_refused", "not_delivered"));
    const first = await dispatchOnce(background, clickSave, ["accessibility_action", "pointer"], fake.send);
    expect(fake.sent.map((a) => a.deliveryMethod)).toEqual(["accessibility_action"]);
    expect(first.outcome).toBe("driver_refused");
    // A later pointer click on the same target is refused twice over: by the setting, and as a swap.
    expect(reason(checkEffects(background, "click", "pointer"))).toBe("effect_not_allowed");
    const swap = checkMethodSwap([first], { ...clickSave, deliveryMethod: "pointer" });
    expect(swap?.reason).toBe("method_swap_refused");
    expect(swap?.refusedEffects).toEqual(["takes_focus", "moves_pointer"]);
  });

  it("does not retry in foreground either, and refuses the swap there too", async () => {
    const fake = driver((action) => result(action, "failed_after_send", "uncertain"));
    const first = await dispatchOnce(foreground, clickSave, ["accessibility_action", "pointer"], fake.send);
    expect(fake.sent).toHaveLength(1);
    expect(verdictFor(first).verdict).toBe("look_again");
    expect(checkMethodSwap([first], { ...clickSave, deliveryMethod: "pointer" })?.reason).toBe("method_swap_refused");
  });

  it("allows a method with no added effects after a failure, and anything after a confirmed result", () => {
    const failedPointer = result({ ...clickSave, deliveryMethod: "pointer" }, "driver_refused", "not_delivered");
    expect(checkMethodSwap([failedPointer], { ...clickSave, deliveryMethod: "accessibility_action" })).toBeUndefined();
    const confirmed = result({ ...clickSave, deliveryMethod: "accessibility_action" }, "confirmed", "delivered_verified");
    expect(checkMethodSwap([confirmed], { ...clickSave, deliveryMethod: "pointer" })).toBeUndefined();
    const otherTarget = result({ verb: "click", target: { id: "open", label: "Open" }, deliveryMethod: "accessibility_action" }, "driver_refused", "not_delivered");
    expect(checkMethodSwap([otherTarget], { ...clickSave, deliveryMethod: "pointer" })).toBeUndefined();
  });

  it("matches the failed target by its ID when a fresh look relabels it, and by a normalized label without one", () => {
    const failed = result({ ...clickSave, deliveryMethod: "accessibility_action" }, "driver_refused", "not_delivered");
    const relabelled = { verb: "click", target: { id: " save ", label: "Save changes" }, deliveryMethod: "pointer" } as const;
    expect(checkMethodSwap([failed], relabelled)?.reason).toBe("method_swap_refused");
    const failedByLabel = result({ verb: "click", target: { label: "Save  Draft" }, deliveryMethod: "accessibility_action" }, "driver_refused", "not_delivered");
    expect(checkMethodSwap([failedByLabel], { verb: "click", target: { label: " save draft" }, deliveryMethod: "pointer" })?.reason).toBe("method_swap_refused");
  });

  it("keeps the guard after a confirmed outcome the host could not verify", () => {
    const unverified = result({ ...clickSave, deliveryMethod: "accessibility_action" }, "confirmed", "delivered_unverified");
    expect(verdictFor(unverified).verdict).toBe("look_again");
    expect(checkMethodSwap([unverified], { ...clickSave, deliveryMethod: "pointer" })?.reason).toBe("method_swap_refused");
    const typeSave: ComputerUseAction = { verb: "type", target: saveButton, requestedChars: 5 };
    const partial: ActionResult = {
      ...result({ ...typeSave, deliveryMethod: "set_value" }, "confirmed", "delivered_verified"),
      typing: { requestedChars: 5, confirmedChars: 2 },
    };
    expect(verdictFor(partial).verdict).toBe("look_again");
    expect(checkMethodSwap([partial], { ...typeSave, deliveryMethod: "clipboard" })?.refusedEffects).toEqual(["takes_focus", "writes_clipboard"]);
  });

  it("sends nothing for a refused choice and stops with main's policy verdict", async () => {
    const fake = driver((action) => result(action, "confirmed", "delivered_verified"));
    const refusal = await dispatchOnce(background, clickSave, ["pointer"], fake.send);
    expect(fake.sent).toEqual([]);
    expect(refusal).toMatchObject({ outcome: "policy_refused", policyRefusalCode: "effect_not_allowed", disposition: { delivery: "not_delivered", retry: "safe" } });
    expect(verdictFor(refusal)).toMatchObject({ verdict: "stop", recovery: "Ask the person." });
  });

  it("keeps main's delivery-method lock after an effect refusal", async () => {
    const refusal = await dispatchOnce(background, clickSave, ["pointer"], async () => {
      throw new Error("must not send");
    });
    const next = evaluateNextStep([refusal], { ...clickSave, deliveryMethod: "pointer" });
    expect(next).toMatchObject({ allowed: false, code: "policy_refusal_locked" });
  });

  it("never copies typed text into a refusal", async () => {
    const refusal = await dispatchOnce(background, { verb: "type", target: saveButton, text: "hunter2" }, ["clipboard"], async () => {
      throw new Error("must not send");
    });
    expect(JSON.stringify(refusal)).not.toContain("hunter2");
    expect(refusal.action.requestedChars).toBe(7);
  });

  it("sends an allowed choice once with its method", async () => {
    const fake = driver((action) => result(action, "confirmed", "delivered_verified"));
    const done = await dispatchOnce(background, { verb: "type", target: saveButton, requestedChars: 3 }, ["set_value", "keyboard"], fake.send);
    expect(fake.sent.map((a) => a.deliveryMethod)).toEqual(["set_value"]);
    expect(done.outcome).toBe("confirmed");
  });
});
