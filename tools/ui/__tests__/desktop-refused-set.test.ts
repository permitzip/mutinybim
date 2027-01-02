/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0

import { absentEvidence, knownEvidence, unknownEvidence } from "../fail-closed-evidence.ts";
import {
  BUILT_IN_DESKTOP_REFUSED_SET,
  builtInDesktopRefusedSetIsValid,
  checkDesktopChord,
  checkDesktopTarget,
  DESKTOP_PLATFORMS,
  desktopRefusalTraceOptions,
  evaluateDesktopScreenPolicy,
  loadDesktopRefusedSet,
  markRootWindows,
  REFUSED_CATEGORIES,
  type DesktopPlatform,
  type DesktopRefusedSet,
  type DesktopWindowFacts,
} from "../desktop-refused-set.ts";
import { evaluateScreenPolicy, type PolicyManifest, type TargetFacts } from "../policy-replay.ts";
import { redactTraceRecord } from "../trace-store.ts";

function refusedSet(platform: DesktopPlatform = "windows", extension?: unknown): DesktopRefusedSet {
  const made = loadDesktopRefusedSet(platform, extension);
  if (!made.ok) throw new Error(made.message);
  return made.refusedSet;
}
const win = (image: string, windowClass = "Chrome_WidgetWin_1", owners: DesktopWindowFacts["owners"] = absentEvidence()): DesktopWindowFacts =>
  ({ image: knownEvidence(image), windowClass: knownEvidence(windowClass), owners });
const unlocked = knownEvidence("unlocked" as const);
const outcome = (d: { outcome: string; reason: string }) => (d.outcome === "allow" ? "allow" : d.reason);
const category = (d: { outcome: string; category?: string }) => (d.outcome === "allow" ? "allow" : d.category);
const REVIT = "C:\\Program Files\\Autodesk\\Revit 2026\\Revit.exe";
const NOW = 1_700_000_000_000;

function manifest(allowedTargets: readonly string[]): PolicyManifest {
  return { sessionId: "sess-3509", mode: "desktop", allowedTargets, expiresAtMs: NOW + 60_000, idleTimeoutMs: 15_000, maxSteps: 10, maxActions: 10 };
}
const facts = (app: string): TargetFacts => ({ approvalMarker: "known_outside", protectedField: "known_safe", app, surface: "desktop", role: "button" });

describe("desktop refused set: data", () => {
  it("rejects null and multi-key extensions before creating a policy", () => {
    for (const bad of [null, { blockedChords: [{ platform: "windows", keys: ["ctrl", "a", "b"], why: "invalid" }] }]) {
      expect(loadDesktopRefusedSet("windows", bad)).toMatchObject({ ok: false, errorCode: "INVALID_EXTENSION" });
    }
    expect(checkDesktopChord(refusedSet(), ["ctrl", "s"]).outcome).toBe("allow");
  });

  it("keeps every chord immutable and separate from caller and built-in arrays", () => {
    const keys = ["ctrl", "s"];
    const set = refusedSet("windows", { blockedChords: [{ platform: "windows", keys, why: "local" }] });
    keys.pop();
    for (const chord of [...set.blockedChords, ...BUILT_IN_DESKTOP_REFUSED_SET.blockedChords]) {
      expect(Object.isFrozen(chord.keys)).toBe(true);
    }
    expect(set.blockedChords[0]!.keys).not.toBe(refusedSet().blockedChords[0]!.keys);
    expect(checkDesktopChord(set, ["ctrl", "s"]).outcome).toBe("refuse");
    expect(checkDesktopChord(set, ["ctrl", "p"]).outcome).toBe("allow");
  });

  it("is valid against its own schema, with entries in every category on every platform", () => {
    expect(builtInDesktopRefusedSetIsValid()).toBe(true);
    for (const platform of DESKTOP_PLATFORMS) {
      for (const cat of REFUSED_CATEGORIES) {
        expect(BUILT_IN_DESKTOP_REFUSED_SET.refusedTargets.some((e) => e.platform === platform && e.category === cat)).toBe(true);
      }
      expect(BUILT_IN_DESKTOP_REFUSED_SET.blockedChords.some((e) => e.platform === platform)).toBe(true);
    }
  });

  it("lets an extension add entries but never remove one, and refuses a bad extension whole", () => {
    const extended = refusedSet("windows", { refusedTargets: [{ platform: "windows", category: "credential_store", image: "vault-tool.exe", why: "a team vault" }] });
    expect(extended.refusedTargets.length).toBe(refusedSet().refusedTargets.length + 1);
    expect(category(checkDesktopTarget(extended, unlocked, win("D:\\tools\\Vault-Tool.exe")))).toBe("credential_store");
    expect(extended.digest).not.toBe(refusedSet().digest);
    for (const bad of [
      { remove: ["cmd.exe"] },
      { allow: ["cmd.exe"] },
      { refusedTargets: [{ platform: "windows", category: "terminal", why: "no image or class" }] },
      { refusedTargets: [{ platform: "windows", category: "terminal", image: "C:\\Windows\\cmd.exe", why: "a path, not a name" }] },
      { refusedTargets: [{ platform: "windows", category: "games", image: "x.exe", why: "unknown category" }] },
      { refusedTargets: [{ platform: "windows", category: "terminal", image: "x.exe", why: "extra", enabled: false }] },
      { blockedChords: [{ platform: "windows", keys: [], why: "empty" }] },
      "cmd.exe",
    ]) {
      const made = loadDesktopRefusedSet("windows", bad);
      expect(made.ok ? "ok" : made.errorCode).toBe("INVALID_EXTENSION");
    }
    const beos = loadDesktopRefusedSet("beos");
    expect(beos.ok ? "ok" : beos.errorCode).toBe("INVALID_PLATFORM");
  });

  it("is frozen and carries a CNSA 2.0 sha384 digest", () => {
    const made = refusedSet();
    expect(made.digest).toMatch(/^sha384:[0-9a-f]{96}$/);
    expect(Object.isFrozen(made) && Object.isFrozen(made.refusedTargets) && Object.isFrozen(made.refusedTargets[0])).toBe(true);
    expect(refusedSet().digest).toBe(made.digest);
    expect(refusedSet("linux").digest).not.toBe(made.digest);
  });
});

describe("desktop refused set: windows", () => {
  it("refuses each category on Windows, by resolved image or window class", () => {
    const set = refusedSet();
    const check = (w: DesktopWindowFacts) => category(checkDesktopTarget(set, unlocked, w));
    expect(check(win("C:\\Windows\\System32\\cmd.exe", "ConsoleWindowClass"))).toBe("terminal");
    expect(check(win("C:\\Program Files\\WindowsApps\\WindowsTerminal.exe"))).toBe("terminal");
    expect(check(win("C:\\Windows\\explorer.exe", "#32770"))).toBe("launcher");
    expect(check(win("C:\\Windows\\System32\\wscript.exe"))).toBe("launcher");
    expect(check(win("C:\\Program Files\\KeePassXC\\KeePassXC.exe"))).toBe("credential_store");
    expect(check(win("C:\\Windows\\System32\\consent.exe"))).toBe("os_security");
    expect(check(win("C:\\Windows\\System32\\someprompt.exe", "Credential Dialog Xaml Host"))).toBe("os_security");
  });

  it("refuses each category on macOS and Linux too, with case folded", () => {
    expect(category(checkDesktopTarget(refusedSet("macos"), unlocked, win("/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", "")))).toBe("terminal");
    expect(category(checkDesktopTarget(refusedSet("macos"), unlocked, win("/System/Library/CoreServices/SecurityAgent.bundle/Contents/MacOS/SecurityAgent", "")))).toBe("os_security");
    expect(category(checkDesktopTarget(refusedSet("linux"), unlocked, win("/usr/bin/keepassxc", "KeePassXC")))).toBe("credential_store");
    expect(category(checkDesktopTarget(refusedSet("linux"), unlocked, win("/usr/bin/krunner", "krunner")))).toBe("launcher");
    expect(category(checkDesktopTarget(refusedSet("linux"), unlocked, win("/opt/app/KeePassXC", "viewer")))).toBe("credential_store");
  });

  it("refuses a console owned or hosted by an allowed app", () => {
    const hosted = win(REVIT, "ConsoleWindowClass");
    expect(category(checkDesktopTarget(refusedSet(), unlocked, hosted))).toBe("terminal");
    const child = win(REVIT, "#32770", knownEvidence([{ image: knownEvidence("C:\\Windows\\System32\\conhost.exe"), windowClass: knownEvidence("ConsoleWindowClass") }]));
    const decision = checkDesktopTarget(refusedSet(), unlocked, child);
    expect([outcome(decision), category(decision)]).toEqual(["refused_target", "terminal"]);
  });

  it("refuses a window it cannot resolve, before any look", () => {
    const cases: DesktopWindowFacts[] = [
      { image: unknownEvidence("access denied"), windowClass: knownEvidence("X"), owners: absentEvidence() },
      { image: absentEvidence(), windowClass: knownEvidence("X"), owners: absentEvidence() },
      { image: knownEvidence("Revit.exe"), windowClass: unknownEvidence("read failed"), owners: absentEvidence() },
      { image: knownEvidence("Revit.exe"), windowClass: knownEvidence("X"), owners: unknownEvidence("read failed") },
      { image: knownEvidence("Revit.exe"), windowClass: knownEvidence("X"), owners: knownEvidence([{ image: unknownEvidence("gone"), windowClass: knownEvidence("Y") }]) },
    ];
    for (const w of cases) expect(category(checkDesktopTarget(refusedSet(), unlocked, w))).toBe("unresolved");
  });

  it("refuses everything while locked, on the secure desktop, or when the lock state is unknown", () => {
    const revit = win(REVIT);
    expect(outcome(checkDesktopTarget(refusedSet(), knownEvidence("locked" as const), revit))).toBe("screen_locked");
    expect(outcome(checkDesktopTarget(refusedSet(), knownEvidence("secure_desktop" as const), revit))).toBe("screen_locked");
    expect(outcome(checkDesktopTarget(refusedSet(), unknownEvidence("no session"), revit))).toBe("evidence_unknown");
    expect(checkDesktopTarget(refusedSet(), unlocked, win("C:\\Program Files\\Autodesk\\Revit 2026\\REVIT.EXE"))).toMatchObject({ outcome: "allow", app: "revit.exe" });
  });

  it("marks refused windows in the root list", () => {
    const marked = markRootWindows(refusedSet(), unlocked, [win(REVIT), win("C:\\Windows\\System32\\cmd.exe")]);
    expect(marked.map((m) => [outcome(m.decision), category(m.decision)])).toEqual([["allow", "allow"], ["refused_target", "terminal"]]);
  });
});

describe("desktop refused set with main's screen policy", () => {
  it("wins over an allowed entry for the same app, which main's evaluator alone would allow", () => {
    const bitwarden = win("C:\\Program Files\\Bitwarden\\Bitwarden.exe");
    expect(evaluateScreenPolicy(manifest(["bitwarden.exe"]), { kind: "click" }, facts("bitwarden.exe"), NOW).outcome).toBe("allow");
    const decision = evaluateDesktopScreenPolicy({
      refusedSet: refusedSet(), manifest: manifest(["bitwarden.exe"]), action: { kind: "click" }, targetFacts: facts("bitwarden.exe"), screen: unlocked, window: bitwarden, nowMs: NOW,
    });
    expect(decision).toMatchObject({ outcome: "refuse", reason: "refused_target", category: "credential_store" });
  });

  it("ignores the caller's app name and title: a terminal named and titled after an allowed app is refused", () => {
    const disguised = { ...win("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "ConsoleWindowClass"), title: "Revit 2026 - Project1" };
    const decision = evaluateDesktopScreenPolicy({
      refusedSet: refusedSet(), manifest: manifest(["revit.exe", "Revit 2026 - Project1"]), action: { kind: "type" }, targetFacts: facts("revit.exe"), screen: unlocked, window: disguised, nowMs: NOW,
    });
    expect(decision).toMatchObject({ outcome: "refuse", reason: "refused_target", category: "terminal" });
  });

  it("hands main's allowed list the resolved image, not the name the caller passed", () => {
    const notepad = win("C:\\Apps\\notepad.exe");
    const spoofed = evaluateDesktopScreenPolicy({
      refusedSet: refusedSet(), manifest: manifest(["revit.exe"]), action: { kind: "click" }, targetFacts: facts("revit.exe"), screen: unlocked, window: notepad, nowMs: NOW,
    });
    expect(spoofed).toMatchObject({ outcome: "refuse", reason: "target_not_allowed" });
    const allowed = evaluateDesktopScreenPolicy({
      refusedSet: refusedSet(), manifest: manifest(["revit.exe"]), action: { kind: "click" }, targetFacts: facts("something else"), screen: unlocked, window: win(REVIT), nowMs: NOW,
    });
    expect(allowed).toEqual({ outcome: "allow", reason: "allowed", ruleId: "policy.allow" });
  });

  it("routes a refused step to the trace store's suppressed channel, so nothing about the window is kept", () => {
    const decision = checkDesktopTarget(refusedSet(), unlocked, win("C:\\Windows\\System32\\cmd.exe", "ConsoleWindowClass"));
    const record = { step: 4, timestamp: "2027-01-01T00:00:00.000Z", action: "look", title: "C:\\Users\\someone> secret", tree: { name: "history" } };
    expect(redactTraceRecord(record, desktopRefusalTraceOptions(decision))).toEqual({ step: 4, channel: "suppressed", reason: "private_window", timestamp: "2027-01-01T00:00:00.000Z" });
    expect(desktopRefusalTraceOptions(checkDesktopTarget(refusedSet(), knownEvidence("locked" as const), win(REVIT)))).toEqual({ suppressed: { reason: "private_window" } });
    expect(desktopRefusalTraceOptions(checkDesktopTarget(refusedSet(), unlocked, win(REVIT)))).toBeUndefined();
  });
});

describe("desktop refused set: chords", () => {
  it("refuses the Windows system chords and any chord that holds one", () => {
    for (const keys of [["alt", "f4"], ["win", "l"], ["win", "d"], ["win", "r"], ["win", "x"], ["win", "e"], ["alt", "tab"], ["ctrl", "shift", "esc"], ["ctrl", "win", "r"], ["shift", "alt", "F4"], ["Meta"]]) {
      expect([keys, outcome(checkDesktopChord(refusedSet(), keys))]).toEqual([keys, "shortcut_refused"]);
    }
  });

  it("can never send Ctrl+Alt+Delete, on any platform", () => {
    for (const platform of DESKTOP_PLATFORMS) {
      expect(outcome(checkDesktopChord(refusedSet(platform), ["ctrl", "alt", "delete"]))).toBe("shortcut_refused");
      expect(outcome(checkDesktopChord(refusedSet(platform), ["Control", "Shift", "Alt", "Del"]))).toBe("shortcut_refused");
    }
  });

  it("refuses system chords on macOS and Linux", () => {
    expect(outcome(checkDesktopChord(refusedSet("macos"), ["cmd", "q"]))).toBe("shortcut_refused");
    expect(outcome(checkDesktopChord(refusedSet("macos"), ["cmd", "option", "esc"]))).toBe("shortcut_refused");
    expect(outcome(checkDesktopChord(refusedSet("linux"), ["ctrl", "alt", "t"]))).toBe("shortcut_refused");
    expect(outcome(checkDesktopChord(refusedSet("linux"), ["super", "a"]))).toBe("shortcut_refused");
  });

  it("passes ordinary chords", () => {
    for (const keys of [["ctrl", "s"], ["ctrl", "c"], ["ctrl", "shift", "e"], ["alt", "f"], ["shift", "tab"], ["enter"], ["f4"], ["ctrl", "f4"]]) {
      expect([keys, outcome(checkDesktopChord(refusedSet(), keys))]).toEqual([keys, "allow"]);
    }
    expect(outcome(checkDesktopChord(refusedSet("macos"), ["cmd", "c"]))).toBe("allow");
  });

  it("refuses anything that is not a chord", () => {
    for (const keys of [[], ["a", "b"], "alt+f4", null, [3], ["ctrl", "a", "b", "c", "d", "e"]]) {
      expect(outcome(checkDesktopChord(refusedSet(), keys))).toBe("shortcut_refused");
    }
  });
});
