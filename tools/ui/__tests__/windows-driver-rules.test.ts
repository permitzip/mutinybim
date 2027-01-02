/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
//
// The Windows driver rules (#3525) on recorded-shape reads: no native code, no real windows, no processes.

import { absentEvidence as absent, knownEvidence as known, unknownEvidence as unknown, type Evidence } from "../fail-closed-evidence";
import { type ScreenRect } from "../local-ocr-adapter";
import {
  checkHitTest, checkResponsive, chooseCapture, mayReadSelectedText, mayReadValue, onScreen, pickAppWindow, planLook, refind, sameElement,
  WINDOWS_RULE_REFUSAL_REASONS, type ElementIdentity, type WindowRead,
} from "../windows-driver-rules";

const code = (result: { outcome: string; reason?: string }) => (result.outcome === "allow" ? "ok" : result.reason);

const el = (runtimeId: Evidence<readonly number[]>, automationId = "OkButton"): ElementIdentity => ({ runtimeId, automationId: known(automationId) });
const empty = () => el(known([]));

const PRIMARY: ScreenRect = { x: 0, y: 0, width: 1920, height: 1080 };
const LEFT: ScreenRect = { x: -2560, y: 0, width: 2560, height: 1440 };

function win(overrides: Partial<WindowRead> = {}): WindowRead {
  return {
    handle: "0x100", ownerHandle: null, bounds: { x: 100, y: 100, width: 800, height: 600 },
    visible: known(true), minimized: known(false), cloaked: known(false), enabled: known(true), toolWindow: known(false), dpi: known(96),
    ...overrides,
  };
}

describe("Windows driver rules (#3525)", () => {
  it("names its four refusal reasons", () => {
    expect([...WINDOWS_RULE_REFUSAL_REASONS].sort()).toEqual(["app_unresponsive", "capture_unavailable", "identity_unproven", "target_occluded"]);
  });

  describe("rule 4: an unresponsive window is not walked", () => {
    it("passes a prompt answer and refuses a slow, missing or nonsense one", () => {
      expect(code(checkResponsive(known(40)))).toBe("ok");
      expect(code(checkResponsive(known(501)))).toBe("app_unresponsive");
      expect(code(checkResponsive(unknown("SendMessageTimeout timed out")))).toBe("app_unresponsive");
      expect(code(checkResponsive(absent()))).toBe("app_unresponsive");
      expect(code(checkResponsive(known(Number.NaN)))).toBe("app_unresponsive");
      expect(code(checkResponsive(known(-1)))).toBe("app_unresponsive");
    });
  });

  describe("rule 5: identity", () => {
    it("keeps two controls with empty RuntimeIds distinct: never proven the same", () => {
      expect(code(sameElement(empty(), empty()))).toBe("identity_unproven");
      expect(code(sameElement(el(unknown("read failed")), el(known([42, 1]))))).toBe("identity_unproven");
    });

    it("does not accept a matching AutomationId as proof", () => {
      expect(code(sameElement(el(known([]), "Save"), el(known([]), "Save")))).toBe("identity_unproven");
      expect(sameElement(el(known([42, 7]), "Save"), el(known([42, 8]), "Save"))).toEqual({ outcome: "allow", same: false });
    });

    it("compares non-empty RuntimeIds part by part, and lets CompareElements decide when it answered", () => {
      expect(sameElement(el(known([42, 7, 3])), el(known([42, 7, 3])))).toEqual({ outcome: "allow", same: true });
      expect(sameElement(el(known([42, 7])), el(known([42, 7, 3])))).toEqual({ outcome: "allow", same: false });
      expect(sameElement(empty(), empty(), known(true))).toEqual({ outcome: "allow", same: true });
      expect(code(sameElement(empty(), empty(), unknown("element released")))).toBe("identity_unproven");
    });

    it("refinds only one proven match: a duplicate AutomationId never substitutes", () => {
      const target = el(known([42, 7]), "Save");
      const sameIdOtherControl = el(known([42, 9]), "Save");
      expect(code(refind(target, [sameIdOtherControl, el(known([]), "Save")]))).toBe("identity_unproven");
      expect(refind(target, [sameIdOtherControl, el(known([42, 7]), "Save")])).toEqual({ outcome: "allow", index: 1 });
      expect(code(refind(target, [el(known([42, 7])), el(known([42, 7]))]))).toBe("identity_unproven");
      expect(code(refind(empty(), [empty()]))).toBe("identity_unproven");
    });
  });

  describe("rule 6: which window is the app's", () => {
    it("prefers a normal window over tiny helper and tool windows of the same process", () => {
      const helper = win({ handle: "0x1", bounds: { x: 0, y: 0, width: 1, height: 1 } });
      const palette = win({ handle: "0x2", toolWindow: known(true) });
      const main = win({ handle: "0x3" });
      const picked = pickAppWindow([helper, palette, main]);
      expect(picked.outcome === "allow" && picked.window.handle).toBe("0x3");
    });

    it("follows a disabled owner to its open modal dialog", () => {
      const main = win({ handle: "0x3", enabled: known(false) });
      const dialog = win({ handle: "0x4", ownerHandle: "0x3", bounds: { x: 300, y: 300, width: 400, height: 200 } });
      const picked = pickAppWindow([main, dialog]);
      expect(picked.outcome === "allow" && picked.window.handle).toBe("0x4");
    });

    it("follows a disabled owner past the tool palette it owns to the modal dialog", () => {
      const palette = win({ handle: "0x5", ownerHandle: "0x3", toolWindow: known(true), bounds: { x: 0, y: 0, width: 200, height: 400 } });
      const dialog = win({ handle: "0x4", ownerHandle: "0x3", bounds: { x: 300, y: 300, width: 400, height: 200 } });
      const main = win({ handle: "0x3", enabled: known(false) });
      const picked = pickAppWindow([palette, dialog, main]);
      expect(picked.outcome === "allow" && picked.window.handle).toBe("0x4");
      expect(code(pickAppWindow([palette, main]))).toBe("identity_unproven");
      expect(code(pickAppWindow([{ ...palette, toolWindow: unknown("read failed") }, main]))).toBe("identity_unproven");
    });

    it("refuses when it cannot tell", () => {
      expect(code(pickAppWindow([]))).toBe("identity_unproven");
      expect(code(pickAppWindow([win({ cloaked: unknown("DWM read failed") })]))).toBe("identity_unproven");
      expect(code(pickAppWindow([win({ enabled: unknown("read failed") })]))).toBe("identity_unproven");
      expect(code(pickAppWindow([win({ enabled: known(false) })]))).toBe("identity_unproven");
      const a = win({ handle: "0xA", enabled: known(false) });
      const b = win({ handle: "0xB", ownerHandle: "0xA", enabled: known(false) });
      const c = win({ handle: "0xA", ownerHandle: "0xB", enabled: known(false) });
      expect(code(pickAppWindow([a, b, c]))).toBe("identity_unproven");
    });
  });

  describe("rule 7: what is never read", () => {
    it("reads a value only when the control is proven not to be a password", () => {
      expect(mayReadValue(known(false))).toBe(true);
      expect(mayReadValue(known(true))).toBe(false);
      expect(mayReadValue(unknown("IsPassword not supported"))).toBe(false);
      expect(mayReadValue(absent())).toBe(false);
    });

    it("keeps the protected-field rules for a control proven not to be a password", () => {
      expect(mayReadValue(known(false), { autocomplete: "one-time-code" })).toBe(false);
      expect(mayReadValue(known(false), { name: "cardnumber" })).toBe(false);
      expect(mayReadValue(known(false), { name: "wall-height" })).toBe(true);
    });

    it("skips selected text on browser-engine windows known to crash", () => {
      expect(mayReadSelectedText(known("Chrome_WidgetWin_1"))).toBe(false);
      expect(mayReadSelectedText(known("Chrome_RenderWidgetHostHWND"))).toBe(false);
      expect(mayReadSelectedText(known("Notepad"))).toBe(true);
      expect(mayReadSelectedText(unknown("class name not read"))).toBe(false);
    });
  });

  describe("rules 9 and 10: when a look gets a picture", () => {
    it("treats a window at negative x on a second monitor as on screen", () => {
      const left = win({ bounds: { x: -1800, y: 200, width: 800, height: 600 } });
      expect(onScreen(left.bounds, [PRIMARY, LEFT])).toBe(true);
      expect(planLook(left, [PRIMARY, LEFT])).toEqual({ picture: true, scale: 1 });
      expect(planLook(left, [PRIMARY])).toEqual({ picture: false, reason: "offscreen", pixelActions: false });
    });

    it("reads the scale per window, at 100% and 200%", () => {
      expect(planLook(win({ dpi: known(96) }), [PRIMARY])).toEqual({ picture: true, scale: 1 });
      expect(planLook(win({ dpi: known(192) }), [PRIMARY])).toEqual({ picture: true, scale: 2 });
      expect(planLook(win({ dpi: unknown("GetDpiForWindow failed") }), [PRIMARY])).toMatchObject({ picture: false, reason: "scale_unknown" });
    });

    it("returns no picture for hidden, minimized, cloaked or tiny windows, or when the state could not be read", () => {
      const reason = (w: WindowRead) => { const plan = planLook(w, [PRIMARY]); return plan.picture ? "picture" : plan.reason; };
      expect(reason(win({ visible: known(false) }))).toBe("not_visible");
      expect(reason(win({ visible: unknown("read failed") }))).toBe("not_visible");
      expect(reason(win({ minimized: known(true) }))).toBe("minimized");
      expect(reason(win({ minimized: unknown("read failed") }))).toBe("minimized");
      expect(reason(win({ cloaked: known(true) }))).toBe("cloaked");
      expect(reason(win({ bounds: { x: 10, y: 10, width: 20, height: 400 } }))).toBe("tiny");
      expect(reason(win({ bounds: { x: Number.NaN, y: 0, width: 800, height: 600 } }))).toBe("tiny");
      expect(reason(win({ bounds: { x: -32000, y: -32000, width: 160, height: 28 } }))).toBe("tiny");
    });
  });

  describe("rule 8: where the picture comes from", () => {
    const target = win({ handle: "0x100" });
    const printed = (handle = "0x100", fullContent = true, blank: Evidence<boolean> = known(false)) => known({ handle, fullContent, blank });
    const base = { window: target, monitors: [PRIMARY], windowsAbove: known([] as WindowRead[]) };

    it("uses PrintWindow with full content on the tree's own handle", () => {
      expect(chooseCapture({ ...base, printWindow: printed(), windowsAbove: unknown("not read") })).toEqual({ outcome: "allow", source: "print_window" });
    });

    it("does not trust a PrintWindow picture of another handle, without full content, or blank", () => {
      const covered = { ...base, windowsAbove: known([win({ handle: "0x900", bounds: { x: 0, y: 0, width: 400, height: 400 } })]) };
      expect(code(chooseCapture({ ...covered, printWindow: printed("0x101") }))).toBe("capture_unavailable");
      expect(code(chooseCapture({ ...covered, printWindow: printed("0x100", false) }))).toBe("capture_unavailable");
      expect(code(chooseCapture({ ...covered, printWindow: printed("0x100", true, known(true)) }))).toBe("capture_unavailable");
      expect(code(chooseCapture({ ...covered, printWindow: printed("0x100", true, unknown("not checked")) }))).toBe("capture_unavailable");
    });

    it("returns capture_unavailable for a covered window instead of copying the covering app's pixels", () => {
      const cover = win({ handle: "0x900", bounds: { x: 850, y: 650, width: 400, height: 400 } });
      expect(code(chooseCapture({ ...base, printWindow: unknown("PrintWindow failed"), windowsAbove: known([cover]) }))).toBe("capture_unavailable");
      const unsureCover = win({ handle: "0x901", visible: unknown("read failed"), bounds: { x: 0, y: 0, width: 200, height: 200 } });
      expect(code(chooseCapture({ ...base, printWindow: unknown("PrintWindow failed"), windowsAbove: known([unsureCover]) }))).toBe("capture_unavailable");
      expect(code(chooseCapture({ ...base, printWindow: unknown("PrintWindow failed"), windowsAbove: unknown("z-order not read") }))).toBe("capture_unavailable");
    });

    it("counts a window above with bounds it cannot read as covering the target", () => {
      for (const bounds of [
        { x: 0, y: 0, width: -400, height: 400 },
        { x: Number.NaN, y: 0, width: 400, height: 400 },
        { x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 400 },
      ]) {
        const malformed = win({ handle: "0x905", bounds });
        expect(code(chooseCapture({ ...base, printWindow: unknown("PrintWindow failed"), windowsAbove: known([malformed]) }))).toBe("capture_unavailable");
      }
      const hiddenMalformed = win({ handle: "0x906", visible: known(false), bounds: { x: 0, y: 0, width: -1, height: -1 } });
      expect(chooseCapture({ ...base, printWindow: absent(), windowsAbove: known([hiddenMalformed]) })).toEqual({ outcome: "allow", source: "screen_copy" });
    });

    it("allows a screen copy only for a wholly on-screen target with nothing above it", () => {
      const elsewhere = win({ handle: "0x902", bounds: { x: 1000, y: 0, width: 400, height: 90 } });
      const hidden = win({ handle: "0x903", visible: known(false), bounds: { x: 0, y: 0, width: 1920, height: 1080 } });
      const otherDesktop = win({ handle: "0x904", cloaked: known(true), bounds: { x: 0, y: 0, width: 1920, height: 1080 } });
      expect(chooseCapture({ ...base, printWindow: absent(), windowsAbove: known([elsewhere, hidden, otherDesktop]) })).toEqual({ outcome: "allow", source: "screen_copy" });
      const spanning = win({ bounds: { x: -400, y: 100, width: 800, height: 600 } });
      expect(chooseCapture({ window: spanning, monitors: [PRIMARY, LEFT], printWindow: absent(), windowsAbove: known([]) })).toEqual({ outcome: "allow", source: "screen_copy" });
      expect(code(chooseCapture({ window: spanning, monitors: [PRIMARY], printWindow: absent(), windowsAbove: known([]) }))).toBe("capture_unavailable");
    });
  });

  describe("rule 11: a hit test fails closed", () => {
    const target = el(known([42, 7]));

    it("allows the target and its children, including a child with no usable id", () => {
      expect(code(checkHitTest(target, known({ hit: el(known([42, 7])), ancestors: [] })))).toBe("ok");
      expect(code(checkHitTest(target, known({ hit: empty(), ancestors: [el(known([42, 7])), el(known([42]))] })))).toBe("ok");
    });

    it("refuses an error, another control, or a point it cannot prove", () => {
      expect(code(checkHitTest(target, unknown("ElementFromPoint threw")))).toBe("target_occluded");
      expect(code(checkHitTest(target, absent()))).toBe("target_occluded");
      expect(code(checkHitTest(target, known({ hit: el(known([99, 1])), ancestors: [el(known([99]))] })))).toBe("target_occluded");
      expect(code(checkHitTest(target, known({ hit: empty(), ancestors: [empty()] })))).toBe("target_occluded");
    });
  });
});
