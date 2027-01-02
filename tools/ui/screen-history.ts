// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3519, the screenshot half: fewer
// screenshots per model call in agent mode.
//
// Two pure rules that agent mode runs over the model's copy of the history
// before every model call. Nothing calls them yet, and the trace is never
// trimmed: `trace-store.ts` keeps every step's digest whatever the model sees.
//
// - `trimScreens(history, n)`: only the last `n` steps that carry an image
//   keep it (default 3, from 1 up to a hard limit of 5; anything else throws a
//   `RangeError`). Older steps keep their text and step number, and their image
//   becomes a placeholder naming the view id and the image's digest. Steps
//   without an image and existing placeholders stay as they are, and the input
//   is never changed.
// - `shouldSendImage(lastSent, current, flags)`: a new screenshot is skipped
//   only when its digest exactly matches the last one sent for the same
//   window. It is always sent on the first look, after a reset, on a window
//   change, when asked, and when either digest is not a well-formed `sha384:`
//   content digest. The accessibility tree is never an input, so "unchanged"
//   can never be inferred from it. The result carries `next`, the base to keep:
//   a skipped look never moves it.
//
// Digests are the trace's own: `sha384:<96 lowercase hex>` content digests
// from `@permitzip/bim-authorship`, as `trace-store.ts` records them in
// `afterScreenshotDigest` and `loop-guard.ts` computes them. View ids are the
// trace's `viewId` (the driver's one-use view token). Placeholder and note
// text is our own words built from ids and digests, never text from the page.

import { parseContentDigest } from "@permitzip/bim-authorship";

/** How many steps keep their image when nothing is set. */
export const DEFAULT_SCREEN_IMAGES = 3;
/** The most steps that can keep an image, whatever is set. */
export const MAX_SCREEN_IMAGES = 5;

/** A screenshot as it goes to the model. `data` is opaque here: base64 or bytes, as the endpoint wants it. */
export interface ScreenImage<Data = string> {
  readonly kind: "image";
  readonly viewId: string;
  readonly screenshotDigest: string;
  readonly data: Data;
}

/** What stays in an older step once its image is dropped. */
export interface ScreenPlaceholder {
  readonly kind: "placeholder";
  readonly viewId: string;
  readonly screenshotDigest: string;
  readonly text: string;
}

/** One step of the history the model sees. `screen` is absent on steps that had no image (a skip note, an action). */
export interface ScreenStep<Data = string> {
  readonly step: number;
  readonly text: string;
  readonly screen?: ScreenImage<Data> | ScreenPlaceholder;
}

export const placeholderText = (step: number, viewId: string, screenshotDigest: string): string =>
  `[screenshot from step ${step} not repeated: view ${viewId}, ${screenshotDigest}]`;

function checkKeep(n: number): void {
  if (!Number.isInteger(n) || n < 1 || n > MAX_SCREEN_IMAGES) {
    throw new RangeError(`screen images to keep must be a whole number from 1 to ${MAX_SCREEN_IMAGES}`);
  }
}

/**
 * Returns a copy of `history` in which only the last `n` steps with an image keep it (default 3, from 1 up to
 * `MAX_SCREEN_IMAGES`). Text, step numbers, order and existing placeholders are kept as they are.
 */
export function trimScreens<Data>(history: readonly ScreenStep<Data>[], n: number = DEFAULT_SCREEN_IMAGES): ScreenStep<Data>[] {
  checkKeep(n);
  let kept = 0;
  const out: ScreenStep<Data>[] = [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const entry = history[i];
    if (entry === undefined) continue;
    const screen = entry.screen;
    if (screen?.kind !== "image" || kept < n) {
      if (screen?.kind === "image") kept += 1;
      out.push(entry);
      continue;
    }
    const placeholder: ScreenPlaceholder = {
      kind: "placeholder",
      viewId: screen.viewId,
      screenshotDigest: screen.screenshotDigest,
      text: placeholderText(entry.step, screen.viewId, screen.screenshotDigest),
    };
    out.push({ step: entry.step, text: entry.text, screen: placeholder });
  }
  return out.reverse();
}

/** The last screenshot the model was actually sent. Reads the model did not see never become this. */
export interface SentImage {
  readonly windowId: string;
  readonly screenshotDigest: string;
  readonly step: number;
}

/** A new look's screenshot. Only these fields are read; a tree or anything else on the object is ignored. */
export interface CurrentImage {
  readonly windowId: string;
  readonly screenshotDigest: string;
  readonly step: number;
}

export interface SendImageFlags {
  /** The person or the agent asked to see the screen. */
  readonly requested?: boolean;
  /** The session or the view was reset since the last image was sent. */
  readonly reset?: boolean;
}

export const SEND_REASONS = ["first_look", "reset", "requested", "window_changed", "digest_unreadable", "changed"] as const;
export type SendReason = (typeof SEND_REASONS)[number];

export type SendDecision =
  | { readonly send: true; readonly reason: SendReason; readonly next: SentImage }
  | { readonly send: false; readonly reason: "unchanged"; readonly note: string; readonly next: SentImage };

export const unchangedNote = (step: number): string => `[screen unchanged since step ${step}]`;

/** True only for a well-formed `sha384:<96 lowercase hex>` digest. A sha512 digest, or anything else, is not read. */
const isSha384Digest = (value: unknown): boolean => {
  if (typeof value !== "string") return false;
  return parseContentDigest(value)?.alg === "sha384";
};

/**
 * Decides whether a new screenshot goes to the model. `next` is what the caller keeps as `lastSent`: the new image
 * when it is sent, the old one when it is skipped, so a skipped look never moves the base.
 */
export function shouldSendImage(lastSent: SentImage | null, current: CurrentImage, flags: SendImageFlags = {}): SendDecision {
  const sent = (reason: SendReason): SendDecision => ({
    send: true,
    reason,
    next: { windowId: current.windowId, screenshotDigest: current.screenshotDigest, step: current.step },
  });
  if (lastSent === null) return sent("first_look");
  if (flags.reset === true) return sent("reset");
  if (flags.requested === true) return sent("requested");
  if (lastSent.windowId !== current.windowId) return sent("window_changed");
  if (!isSha384Digest(lastSent.screenshotDigest) || !isSha384Digest(current.screenshotDigest)) return sent("digest_unreadable");
  if (lastSent.screenshotDigest !== current.screenshotDigest) return sent("changed");
  return { send: false, reason: "unchanged", note: unchangedNote(lastSent.step), next: lastSent };
}
