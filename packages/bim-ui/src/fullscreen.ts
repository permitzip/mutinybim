"use client";

import { useCallback, useSyncExternalStore } from "react";

export interface FullscreenState {
  /** Whether `target` is the element currently shown full screen. */
  readonly active: boolean;
  /** Whether this browser lets a page go full screen at all. */
  readonly supported: boolean;
  /** Puts `target` full screen, or takes it out. Resolves to a problem message, or null on success. */
  readonly toggle: () => Promise<string | null>;
}

export const FULLSCREEN_UNSUPPORTED = "This browser doesn't allow full screen here. Use Open in new window instead.";

/**
 * Browser Fullscreen API on one element. Esc (handled by the browser) exits;
 * `active` follows the browser's own state, so Esc and the button stay in sync.
 */
function subscribeFullscreen(onChange: () => void): () => void {
  document.addEventListener("fullscreenchange", onChange);
  return () => document.removeEventListener("fullscreenchange", onChange);
}

const notOnServer = () => false;

export function useFullscreen(target: HTMLElement | null): FullscreenState {
  // The server render can't know either value; React uses `false` while hydrating, then the browser's.
  const supported = useSyncExternalStore(subscribeFullscreen, () => document.fullscreenEnabled === true, notOnServer);
  const active = useSyncExternalStore(subscribeFullscreen, () => target !== null && document.fullscreenElement === target, notOnServer);

  const toggle = useCallback(async (): Promise<string | null> => {
    if (!supported || !target) return FULLSCREEN_UNSUPPORTED;
    try {
      if (document.fullscreenElement === target) await document.exitFullscreen();
      else await target.requestFullscreen();
      return null;
    } catch (err) {
      console.error("[useFullscreen] full screen request failed", err);
      return "The browser refused full screen. Try again, or use Open in new window.";
    }
  }, [supported, target]);

  return { active, supported, toggle };
}

export const POPUP_BLOCKED = "Your browser blocked the new window. Allow pop-ups for this site, then try again.";

/**
 * Opens MutinyBIM in its own isolated browser window (`noopener,noreferrer`).
 * Passing `noopener` in the feature string lets Chromium put the standalone
 * model in its own renderer process and V8 heap instead of sharing the host
 * tab's heap. Note: by spec `window.open` with `noopener` returns `null` even
 * when the window opens.
 */
export function openInNewWindow(href: string, name: string): string | null {
  try {
    window.open(href, name, "noopener,noreferrer");
    return null;
  } catch {
    return POPUP_BLOCKED;
  }
}
