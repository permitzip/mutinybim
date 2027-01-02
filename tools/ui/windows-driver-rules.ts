// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3525: the reading, identity, capture and
// hit-test rules a Windows UI Automation driver must pass, written before the
// driver exists.
//
// Pure: no native code, no helper script, no window or process access, and no
// input. A helper that reads UI Automation (for example one built on the
// read-only probes in `win-probes/`) hands its raw reads in as main's
// three-state `Evidence` from `fail-closed-evidence.ts`, and these functions
// decide. Each rule turns a silent wrong answer that a published Windows
// bridge has shipped (a click on the wrong control, a picture of the wrong
// window) into a named refusal. A read that could not be made always counts
// as the unsafe answer: only `isKnownTrue` / `isKnownFalse` pass.
//
// Rules (numbered as in the issue):
// - 4  `checkResponsive`: a window that does not answer a no-op message within
//      500 ms, or whose answer could not be read, is not walked
//      (`app_unresponsive`).
// - 5  `sameElement`, `refind`: two reads are the same control only when
//      CompareElements says so or two non-empty RuntimeIds match. An empty or
//      unread RuntimeId, or an AutomationId alone, is `identity_unproven`. A
//      fresh read must hold exactly one proven match; a control that only shares
//      the AutomationId is never used in its place.
// - 6  `pickAppWindow`: a normal window beats the tiny and tool windows of the
//      same process; a disabled window hands over to the open dialog it owns,
//      never to a tool window it owns;
//      an ownership loop is refused.
// - 7  `mayReadValue` maps UI Automation's `IsPassword` onto
//      `protected-fields.ts`'s `isProtectedField`, so an unknown flag counts as
//      a password and every other protected-field rule still applies.
//      `mayReadSelectedText` skips the Chromium window classes known to crash a
//      helper in a way `try/catch` cannot contain.
// - 9, 10  `planLook`: hidden, minimized, cloaked, tiny or offscreen windows,
//      or one whose scale cannot be read, get the tree but no picture, and
//      pixel actions are refused for that look. Coordinates are physical
//      virtual-screen pixels, so a monitor at negative x is on screen. The scale
//      is read per window.
// - 8  `chooseCapture`: PrintWindow with full content, on the same handle the
//      tree came from, and not blank. Screen pixels are copied only when the
//      window is wholly on screen and no window above it might cover it;
//      otherwise `capture_unavailable`, so another app's pixels never stand in
//      for the target.
// - 11 `checkHitTest` (for the acting slices): a point passes only when it is
//      proven to land on the target or one of its children (`target_occluded`).
//      The grounding ladder's `probePointBeforeClick` reports what is at a
//      point with an AutomationId only, which by rule 5 proves nothing, so a
//      pixel action needs this check on RuntimeIds or CompareElements as well.
//
// Rules 1 to 3 (one operation per helper process, no console window, UTF-8
// JSON lines) belong to the helper process wrapper, and rule 12 (patterns
// before pixels, read the value back) to the acting slices.

import {
  isKnownFalse,
  isKnownTrue,
  type Evidence,
} from "./fail-closed-evidence";
import { type ScreenRect } from "./local-ocr-adapter";
import { isProtectedField, type PasswordStatus, type ProtectedFieldAttributes } from "./protected-fields";

export const WINDOWS_RULE_REFUSAL_REASONS = ["app_unresponsive", "identity_unproven", "capture_unavailable", "target_occluded"] as const;
export type WindowsRuleRefusalReason = (typeof WINDOWS_RULE_REFUSAL_REASONS)[number];

export interface WindowsRuleRefusal {
  readonly outcome: "refuse";
  readonly reason: WindowsRuleRefusalReason;
  readonly ruleId: string;
  readonly detail: string;
}

const refuse = (reason: WindowsRuleRefusalReason, ruleId: string, detail: string): WindowsRuleRefusal => ({ outcome: "refuse", reason, ruleId, detail });

// ---------------------------------------------------------------------------
// Geometry in physical virtual-screen pixels
// ---------------------------------------------------------------------------

const finiteRect = (r: ScreenRect): boolean => [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width >= 0 && r.height >= 0;

/** Area two rectangles share, 0 when they do not overlap or either is malformed. */
export function overlapArea(a: ScreenRect, b: ScreenRect): number {
  if (!finiteRect(a) || !finiteRect(b)) return 0;
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** On screen means it shares some area with a monitor. Negative coordinates are a monitor left of or above the primary. */
export const onScreen = (bounds: ScreenRect, monitors: readonly ScreenRect[]): boolean => monitors.some((m) => overlapArea(bounds, m) > 0);

/** Every pixel is on some monitor. Monitors never overlap in the virtual screen. */
const whollyOnScreen = (bounds: ScreenRect, monitors: readonly ScreenRect[]): boolean =>
  finiteRect(bounds) && bounds.width * bounds.height > 0 && monitors.reduce((sum, m) => sum + overlapArea(bounds, m), 0) === bounds.width * bounds.height;

// ---------------------------------------------------------------------------
// Rule 4: a window that does not answer is not walked
// ---------------------------------------------------------------------------

/** How long a window may take to answer a no-op message sent with a timeout before its tree is walked. */
export const RESPONSIVE_TIMEOUT_MS = 500;

/** `replyMillis` is how long the window took to answer, or not known when the message timed out or failed. */
export function checkResponsive(
  replyMillis: Evidence<number>,
  timeoutMs: number = RESPONSIVE_TIMEOUT_MS,
): { readonly outcome: "allow" } | WindowsRuleRefusal {
  if (replyMillis.state !== "known") return refuse("app_unresponsive", "windows.responsive.no_answer", "The window did not answer, so its tree is not read.");
  const ms = replyMillis.value;
  if (!Number.isFinite(ms) || ms < 0 || ms > timeoutMs) {
    return refuse("app_unresponsive", "windows.responsive.slow", `The window took longer than ${timeoutMs} ms to answer, so its tree is not read.`);
  }
  return { outcome: "allow" };
}

// ---------------------------------------------------------------------------
// Rule 5: identity is proven or refused
// ---------------------------------------------------------------------------

export interface ElementIdentity {
  /** UI Automation RuntimeId. Some apps return an empty one, which proves nothing. */
  readonly runtimeId: Evidence<readonly number[]>;
  /** AutomationId, kept for the trace. Never proof on its own: two controls can share one. */
  readonly automationId: Evidence<string>;
}

export type SameElementResult = { readonly outcome: "allow"; readonly same: boolean } | WindowsRuleRefusal;

const usableRuntimeId = (id: Evidence<readonly number[]>): readonly number[] | null =>
  id.state === "known" && id.value.length > 0 && id.value.every(Number.isInteger) ? id.value : null;

/**
 * Whether two reads are the same control. `compared` is UI Automation's CompareElements answer on the two live
 * elements, when the driver still holds both; it wins. Otherwise two non-empty RuntimeIds decide. Empty or unread
 * RuntimeIds, and AutomationIds of any kind, prove nothing.
 */
export function sameElement(a: ElementIdentity, b: ElementIdentity, compared?: Evidence<boolean>): SameElementResult {
  if (compared !== undefined && compared.state === "known") return { outcome: "allow", same: compared.value };
  const left = usableRuntimeId(a.runtimeId);
  const right = usableRuntimeId(b.runtimeId);
  if (!left || !right) {
    return refuse("identity_unproven", "windows.identity.runtime_id", "A control has no usable RuntimeId, and an AutomationId alone is not proof.");
  }
  return { outcome: "allow", same: left.length === right.length && left.every((part, i) => part === right[i]) };
}

/** Finds the control from an earlier look in a fresh read: exactly one proven match, or a refusal, never a substitute. */
export function refind(
  target: ElementIdentity,
  candidates: readonly ElementIdentity[],
): { readonly outcome: "allow"; readonly index: number } | WindowsRuleRefusal {
  const matches: number[] = [];
  candidates.forEach((candidate, index) => {
    const result = sameElement(target, candidate);
    if (result.outcome === "allow" && result.same) matches.push(index);
  });
  const [only] = matches;
  if (matches.length === 1 && only !== undefined) return { outcome: "allow", index: only };
  return refuse(
    "identity_unproven",
    "windows.identity.refind",
    matches.length === 0 ? "No control in the new read is proven to be the one from the look." : "More than one control matches the one from the look.",
  );
}

// ---------------------------------------------------------------------------
// Rule 6: which window is the app's
// ---------------------------------------------------------------------------

export interface WindowRead {
  /** The window handle as the helper reports it, for example "0x1A2B". */
  readonly handle: string;
  /** The owner window's handle, or null for an unowned top-level window. A modal dialog is owned by the window it blocks. */
  readonly ownerHandle: string | null;
  readonly bounds: ScreenRect;
  readonly visible: Evidence<boolean>;
  readonly minimized: Evidence<boolean>;
  /** DWM cloaking: on another virtual desktop, or hidden by the shell while still "visible". */
  readonly cloaked: Evidence<boolean>;
  readonly enabled: Evidence<boolean>;
  /** WS_EX_TOOLWINDOW: tooltips, floating palettes and other helper windows. */
  readonly toolWindow: Evidence<boolean>;
  /** The window's own DPI under per-monitor awareness; 96 is 100%. */
  readonly dpi: Evidence<number>;
}

/** Narrower or shorter than this, a window is a helper, or nothing a person can see, and gets no picture. */
export const MIN_WINDOW_SIDE = 32;
const tiny = (r: ScreenRect): boolean => !finiteRect(r) || r.width < MIN_WINDOW_SIDE || r.height < MIN_WINDOW_SIDE;

const isNormal = (w: WindowRead): boolean =>
  w.ownerHandle === null && isKnownTrue(w.visible) && isKnownFalse(w.cloaked) && isKnownFalse(w.toolWindow) && !tiny(w.bounds);

/**
 * The window that stands for an app, from all of one process's top-level windows in z-order, top first. A normal
 * window beats the tiny helper windows the same process owns. A disabled window hands over to the open dialog it owns.
 */
export function pickAppWindow(windows: readonly WindowRead[]): { readonly outcome: "allow"; readonly window: WindowRead } | WindowsRuleRefusal {
  let chosen = windows.find(isNormal);
  if (!chosen) return refuse("identity_unproven", "windows.app_window.none", "The app has no visible normal window.");
  for (let hops = 0; hops <= windows.length; hops += 1) {
    if (isKnownTrue(chosen.enabled)) return { outcome: "allow", window: chosen };
    if (!isKnownFalse(chosen.enabled)) return refuse("identity_unproven", "windows.app_window.enabled_unknown", "Whether the app's window takes input could not be read.");
    const owner: WindowRead = chosen;
    // Same test as a normal window, except for the owner: a tool palette the window owns is not the dialog blocking it.
    const dialog = windows.find(
      (w) => w.ownerHandle === owner.handle && isKnownTrue(w.visible) && isKnownFalse(w.cloaked) && isKnownFalse(w.toolWindow) && !tiny(w.bounds),
    );
    if (!dialog) return refuse("identity_unproven", "windows.app_window.no_dialog", "The app's window is disabled and no open dialog of its own was found.");
    chosen = dialog;
  }
  return refuse("identity_unproven", "windows.app_window.owner_loop", "The app's windows own each other in a loop.");
}

// ---------------------------------------------------------------------------
// Rule 7: what is never read
// ---------------------------------------------------------------------------

/** UI Automation's `IsPassword` read as the protected-field classifier's password status. Not known is `unknown`. */
export function passwordStatusFromEvidence(isPassword: Evidence<boolean>): PasswordStatus {
  if (isKnownTrue(isPassword)) return "password";
  if (isKnownFalse(isPassword)) return "not_password";
  return "unknown";
}

/**
 * A control's value is read only when `isProtectedField` says it is not protected, with `IsPassword` as its password
 * status. An unknown `IsPassword` counts as a password, and the other metadata rules (credential, one-time code,
 * payment, secret markers) still apply.
 */
export function mayReadValue(isPassword: Evidence<boolean>, attributes: Omit<ProtectedFieldAttributes, "passwordStatus"> = {}): boolean {
  return !isProtectedField({ ...attributes, passwordStatus: passwordStatusFromEvidence(isPassword) }).protected;
}

/** Window classes where reading the selected text can crash the helper in a way `try/catch` cannot contain. */
export const SELECTED_TEXT_CRASH_CLASSES: readonly string[] = Object.freeze(["Chrome_WidgetWin_1", "Chrome_RenderWidgetHostHWND"]);

/** Selected text is read only from a window whose class is known and not on the crash list. */
export const mayReadSelectedText = (windowClassName: Evidence<string>): boolean =>
  windowClassName.state === "known" && !SELECTED_TEXT_CRASH_CLASSES.includes(windowClassName.value);

// ---------------------------------------------------------------------------
// Rules 9 and 10: when a look gets a picture
// ---------------------------------------------------------------------------

export const NO_PICTURE_REASONS = ["not_visible", "minimized", "cloaked", "tiny", "offscreen", "scale_unknown"] as const;
export type NoPictureReason = (typeof NO_PICTURE_REASONS)[number];

export type LookPlan =
  | { readonly picture: true; readonly scale: number }
  /** The tree is still returned. No picture, and every pixel action is refused for this look. */
  | { readonly picture: false; readonly reason: NoPictureReason; readonly pixelActions: false };

/**
 * Whether a look at this window may take a picture. A hidden, minimized, cloaked, tiny or offscreen window, or one
 * whose scale could not be read, gets none: no image is better than a wrong one.
 */
export function planLook(window: WindowRead, monitors: readonly ScreenRect[]): LookPlan {
  const none = (reason: NoPictureReason): LookPlan => ({ picture: false, reason, pixelActions: false });
  if (!isKnownTrue(window.visible)) return none("not_visible");
  if (!isKnownFalse(window.minimized)) return none("minimized");
  if (!isKnownFalse(window.cloaked)) return none("cloaked");
  if (tiny(window.bounds)) return none("tiny");
  if (!onScreen(window.bounds, monitors)) return none("offscreen");
  const dpi = window.dpi;
  if (dpi.state !== "known" || !Number.isFinite(dpi.value) || dpi.value <= 0) return none("scale_unknown");
  return { picture: true, scale: dpi.value / 96 };
}

// ---------------------------------------------------------------------------
// Rule 8: where the picture comes from
// ---------------------------------------------------------------------------

export interface PrintWindowRead {
  /** The handle PrintWindow was called on. */
  readonly handle: string;
  /** PW_RENDERFULLCONTENT was passed. Without it a GPU-drawn window comes back as its background only. */
  readonly fullContent: boolean;
  /** The picture is one flat colour: the window drew nothing into it. */
  readonly blank: Evidence<boolean>;
}

export interface CaptureInput {
  /** The window the tree came from. The picture must be of this same handle. */
  readonly window: WindowRead;
  readonly printWindow: Evidence<PrintWindowRead>;
  /** Every window above the target in z-order, any process, top first; not known when the order could not be read. */
  readonly windowsAbove: Evidence<readonly WindowRead[]>;
  readonly monitors: readonly ScreenRect[];
}

export type CaptureSource = { readonly outcome: "allow"; readonly source: "print_window" | "screen_copy" } | WindowsRuleRefusal;

/**
 * PrintWindow with full content on the tree's own handle comes first. Copying screen pixels is allowed only when the
 * target is wholly on screen and no window above it may cover any of it; otherwise the copy could show another app as
 * if it were the target.
 */
export function chooseCapture(input: CaptureInput): CaptureSource {
  const pw = input.printWindow;
  if (pw.state === "known" && pw.value.handle === input.window.handle && pw.value.fullContent && isKnownFalse(pw.value.blank)) {
    return { outcome: "allow", source: "print_window" };
  }
  const bounds = input.window.bounds;
  if (!whollyOnScreen(bounds, input.monitors)) {
    return refuse("capture_unavailable", "windows.capture.not_wholly_on_screen", "The window is not wholly on screen, so screen pixels would not be all of it.");
  }
  const above = input.windowsAbove;
  if (above.state !== "known") {
    return refuse("capture_unavailable", "windows.capture.z_order_unknown", "The windows above the target could not be read, so screen pixels may show another app.");
  }
  // Bounds that cannot be read as a rectangle prove nothing about where the window is, so it may cover the target.
  const mayCover = (w: WindowRead): boolean =>
    !isKnownFalse(w.visible) && !isKnownTrue(w.cloaked) && (!finiteRect(w.bounds) || overlapArea(w.bounds, bounds) > 0);
  if (above.value.some(mayCover)) {
    return refuse("capture_unavailable", "windows.capture.covered", "Another window may cover part of the target, so screen pixels could show it.");
  }
  return { outcome: "allow", source: "screen_copy" };
}

// ---------------------------------------------------------------------------
// Rule 11 (acting slices): a hit test fails closed
// ---------------------------------------------------------------------------

export interface HitTestRead {
  /** The control at the point. */
  readonly hit: ElementIdentity;
  /** Its ancestors, nearest first, up to the window. */
  readonly ancestors: readonly ElementIdentity[];
}

/** A pixel action may go ahead only when the point is proven to land on the target or one of its children. */
export function checkHitTest(target: ElementIdentity, hitTest: Evidence<HitTestRead>): { readonly outcome: "allow" } | WindowsRuleRefusal {
  if (hitTest.state !== "known") {
    return refuse("target_occluded", "windows.hit_test.no_answer", "The hit test did not answer, so the point is not proven to land on the target.");
  }
  // A child with no usable id (a button's text, say) is fine when a proven ancestor is the target.
  let unproven = false;
  for (const element of [hitTest.value.hit, ...hitTest.value.ancestors]) {
    const result = sameElement(target, element);
    if (result.outcome === "refuse") unproven = true;
    else if (result.same) return { outcome: "allow" };
  }
  return refuse(
    "target_occluded",
    unproven ? "windows.hit_test.unproven" : "windows.hit_test.other_control",
    unproven ? "The point is not proven to land on the target." : "The point lands on another control.",
  );
}
