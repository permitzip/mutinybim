// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3506: held input is owned by the session
// that pressed it.
//
// A session that holds Shift for a multi-select, or a mouse button for a drag,
// can be stopped at any moment. When it is, exactly what it holds must come
// back up, so the person's next click does what they meant. This ledger is the
// pure bookkeeping for that, kept apart from any driver:
//
// - It records each key and mouse button a session holds down, and says what to
//   release when the session ends for any reason (stop, takeover, session end,
//   a limit, a refusal that ends the session, an error, runner shutdown):
//   exactly what that session holds, last pressed first, skipping anything the
//   person is holding now.
// - While one session holds anything, every other session's input is refused
//   (`input_held`). Looking, reading and waiting send no input and are not.
// - While a session holds a key, its own typing and key chords are refused
//   until release. A click or scroll is not, so Shift+click still works.
// - Releasing something not held, held by another session, or already
//   released is harmless: `send` is false and the driver sends nothing.
// - The stop key puts the person in control: every session's held input is
//   released and every later action, of any kind and from any session, is
//   refused with `person_in_control` until the person resumes on purpose.
//
// The ledger sends nothing and names no DevTools method: a driver (such as
// `cdp-browser-driver.ts`) asks it before each dispatch and sends the returned
// release plan itself. Action kinds are the policy's own `ScreenActionKind`
// from `policy-replay.ts`. It lives in memory: if the process is killed,
// release cannot be promised, and a later slice records held input where the
// next session can find and release it.

import { z } from "zod";
import { INPUT_ACTIONS, type ScreenActionKind } from "./policy-replay";

// ---------------------------------------------------------------------------
// 1. Closed enumerations and the input shape
// ---------------------------------------------------------------------------

export const MOUSE_BUTTONS = ["left", "middle", "right"] as const;
export type MouseButton = (typeof MOUSE_BUTTONS)[number];

/** Every way a session's input can end. Each one releases exactly what the session holds. */
export const RELEASE_REASONS = ["stop", "takeover", "session_end", "limit", "refusal", "error", "shutdown"] as const;
export type ReleaseReason = (typeof RELEASE_REASONS)[number];

export const HELD_INPUT_REFUSAL_CODES = ["person_in_control", "input_held", "hold_limit", "invalid_input"] as const;
export type HeldInputRefusalCode = (typeof HELD_INPUT_REFUSAL_CODES)[number];

/** Longest key name accepted (DevTools `key` values such as `Shift`, `Control`, `ArrowLeft`, `a`). */
export const MAX_KEY_NAME_LENGTH = 32;
/** Most keys and buttons one session may hold at once. */
export const MAX_HELD_PER_SESSION = 8;

/** A key named by its DevTools `key` value, or a mouse button by its DevTools name. */
export type HeldInput =
  | { readonly kind: "key"; readonly key: string }
  | { readonly kind: "button"; readonly button: MouseButton };

/**
 * Held input is checked where it comes in. The shape is closed on purpose:
 * extra fields (such as text to type) are refused, not dropped, so nothing the
 * ledger did not check can ride along to the driver.
 */
export const heldInputSchema: z.ZodType<HeldInput> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("key"), key: z.string().min(1).max(MAX_KEY_NAME_LENGTH) }).strict(),
  z.object({ kind: z.literal("button"), button: z.enum(MOUSE_BUTTONS) }).strict(),
]);

// ---------------------------------------------------------------------------
// 2. Results
// ---------------------------------------------------------------------------

export interface HeldInputAllow {
  readonly decision: "allow";
}

export interface HeldInputRefusal {
  readonly decision: "refuse";
  readonly code: HeldInputRefusalCode;
  readonly message: string;
}

export type HeldInputDecision = HeldInputAllow | HeldInputRefusal;

export interface HeldInputReleaseResult {
  readonly decision: "allow";
  /** False when the session did not hold it: the driver sends nothing. */
  readonly send: boolean;
}

export interface ReleasePlan {
  readonly session: string;
  readonly reason: ReleaseReason;
  /** What the driver must send up, last pressed first, so a Shift+drag lets go of the button before Shift. */
  readonly release: readonly HeldInput[];
  /** Held by this session but now held by the person too: left alone, so their own press is not undone. */
  readonly skipped: readonly HeldInput[];
}

/** Says whether the person is physically holding this key or button now. */
export type PersonHolds = (input: HeldInput) => boolean;

export interface HeldInputLedger {
  /** True after the stop key (or, later, a takeover) until the person resumes. */
  isPersonInControl(): boolean;
  /** What a session holds now, in press order. */
  heldBy(session: string): readonly HeldInput[];
  /** The session holding any input, if one does. At most one can, since others are refused while it holds. */
  holder(): string | undefined;
  /** Checked before the driver sends an action for `session`. Nothing is recorded. */
  checkDispatch(session: string, kind: ScreenActionKind): HeldInputDecision;
  /** Records a key or button going down. Call before sending it; a refusal means nothing may be sent. */
  press(session: string, input: unknown): HeldInputDecision;
  /**
   * Records one key or button coming up. Letting go is never refused for being
   * in the person's control or for another session's hold.
   */
  release(session: string, input: unknown): HeldInputReleaseResult | HeldInputRefusal;
  /**
   * Ends a session's hold for any reason. Returns exactly what it held, last
   * pressed first, minus anything `personHolds` says the person is holding now.
   * The session holds nothing afterwards; a second call returns an empty plan.
   */
  releaseAll(session: string, reason: ReleaseReason, personHolds?: PersonHolds): ReleasePlan;
  /**
   * The person pressed the stop key. Every session's held input is released and
   * every later action is refused with `person_in_control` until `resume`.
   * Pressing it again releases nothing more.
   */
  stopKey(personHolds?: PersonHolds): readonly ReleasePlan[];
  /**
   * The person hands control back on purpose. Only the person's own action may
   * call this. How long they must be idle first is still open in #3506, so this
   * slice sets no wait.
   */
  resume(): void;
}

// ---------------------------------------------------------------------------
// 3. The ledger
// ---------------------------------------------------------------------------

const ALLOW: HeldInputAllow = Object.freeze({ decision: "allow" });

function refuse(code: HeldInputRefusalCode, message: string): HeldInputRefusal {
  return Object.freeze({ decision: "refuse", code, message });
}

const slotOf = (input: HeldInput): string => (input.kind === "key" ? `key:${input.key}` : `button:${input.button}`);

function readInput(input: unknown): HeldInput | HeldInputRefusal {
  const parsed = heldInputSchema.safeParse(input);
  if (!parsed.success) return refuse("invalid_input", "Held input must be exactly a key or a mouse button.");
  return Object.freeze({ ...parsed.data });
}

const isRefusal = (value: HeldInput | HeldInputRefusal): value is HeldInputRefusal =>
  "decision" in value && value.decision === "refuse";

/** Creates an in-memory ledger for one machine's screen sessions. */
export function createHeldInputLedger(): HeldInputLedger {
  /** session -> slot -> input, in press order (Map keeps insertion order). */
  const held = new Map<string, Map<string, HeldInput>>();
  let personInControl = false;

  const heldBy = (session: string): readonly HeldInput[] => Object.freeze([...(held.get(session)?.values() ?? [])]);

  const holder = (): string | undefined => {
    for (const [session, inputs] of held) if (inputs.size > 0) return session;
    return undefined;
  };

  const checkDispatch = (session: string, kind: ScreenActionKind): HeldInputDecision => {
    if (personInControl) {
      return refuse("person_in_control", "The person stopped the agent; every action waits until they resume.");
    }
    if (!INPUT_ACTIONS.has(kind)) return ALLOW;
    const current = holder();
    if (current !== undefined && current !== session) {
      return refuse("input_held", "Another session holds a key or button; its input must be released first.");
    }
    if ((kind === "type" || kind === "key") && heldBy(session).some((input) => input.kind === "key")) {
      return refuse(
        "input_held",
        `This session holds a key, so ${kind === "type" ? "typing" : "a key chord"} waits until it is released.`,
      );
    }
    return ALLOW;
  };

  const releaseAll = (session: string, reason: ReleaseReason, personHolds: PersonHolds = () => false): ReleasePlan => {
    const inputs = [...(held.get(session)?.values() ?? [])].reverse();
    const release: HeldInput[] = [];
    const skipped: HeldInput[] = [];
    for (const input of inputs) (personHolds(input) ? skipped : release).push(input);
    // A physical-state probe may throw. Keep every input available for retry
    // until a complete plan can be handed to the caller.
    held.delete(session);
    return Object.freeze({ session, reason, release: Object.freeze(release), skipped: Object.freeze(skipped) });
  };

  return {
    isPersonInControl: () => personInControl,
    heldBy,
    holder,
    checkDispatch,

    press(session, input) {
      const checked = readInput(input);
      if (isRefusal(checked)) return checked;
      if (personInControl) {
        return refuse("person_in_control", "The person stopped the agent; every action waits until they resume.");
      }
      const current = holder();
      if (current !== undefined && current !== session) {
        return refuse("input_held", "Another session holds a key or button; its input must be released first.");
      }
      const inputs = held.get(session) ?? new Map<string, HeldInput>();
      const slot = slotOf(checked);
      if (!inputs.has(slot) && inputs.size >= MAX_HELD_PER_SESSION) {
        return refuse("hold_limit", `A session can hold at most ${MAX_HELD_PER_SESSION} keys and buttons at once.`);
      }
      inputs.set(slot, checked);
      held.set(session, inputs);
      return ALLOW;
    },

    release(session, input) {
      const checked = readInput(input);
      if (isRefusal(checked)) return checked;
      const inputs = held.get(session);
      const send = inputs?.delete(slotOf(checked)) ?? false;
      if (inputs?.size === 0) held.delete(session);
      return Object.freeze({ decision: "allow", send });
    },

    releaseAll,

    stopKey(personHolds) {
      personInControl = true;
      return Object.freeze([...held.keys()].map((session) => releaseAll(session, "stop", personHolds)));
    },

    resume() {
      personInControl = false;
    },
  };
}
