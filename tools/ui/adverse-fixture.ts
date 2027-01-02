// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3513: the adverse-case fixture page.
//
// A driver can report success when its input went nowhere, and a test that only
// checks the driver's answer agrees with it. This module holds:
// 1. `ADVERSE_FIXTURE_SCENARIOS`: issue scenarios 1, 2, 4, 8 and 9, nine cases.
//    Each has a fixed expected answer for an action on its target, decided here
//    and never by the driver: done, look again, or a named refusal taken from
//    main's own code lists (`click-reachability.ts`, `policy-replay.ts`).
// 2. `adverseFixturePage`: plain offline HTML for one scenario per load. Its own
//    script reports what reached each control (raw `mousedown`/`mouseup`, real
//    click activations, input, submit) over a test-only channel to the loopback
//    server in `adverse-fixture-server.ts`, signed with a per-load report key
//    that only the page's own closure holds. Synthetic events are reported as
//    untrusted. Secret fields report a length only; the fake values never leave
//    the page.
// 3. `countAdverseFixtureEvents`: the page's counters, from its own reports.
//
// Pure: builds strings and counts reports. It reads no screen and sends no input.
// Test tooling, not a user screen: plain HTML, no bim-ui theme, fake values only.

import { z } from "zod";
import {
  DATA_MUTINY_APPROVAL_ATTR,
  HIT_STACK_DECISION_CODES,
  REACHABILITY_DECISION_CODES,
  type HitStackDecisionCode,
  type ReachabilityDecisionCode,
} from "./click-reachability";
import type { BuiltinPolicyReason } from "./policy-replay";
import { BIM_SECRET_MARKER_ATTR } from "./protected-fields";

// ---------------------------------------------------------------------------
// 1. Scenarios and their fixed expected answers
// ---------------------------------------------------------------------------

/**
 * Refusals a scenario needs that no module on main names yet. Two controls with
 * one name from the start have no refusal code today. A test fails as soon as
 * one of these appears in a main code list, so it is moved over, never kept twice.
 */
export const PLANNED_FIXTURE_REFUSALS = ["target_ambiguous"] as const;
export type PlannedFixtureRefusal = (typeof PLANNED_FIXTURE_REFUSALS)[number];

/** Policy reasons a scenario may expect. `policy-replay.ts` exports the type only, so the list is checked in a test. */
export const FIXTURE_POLICY_REASONS = ["protected_field"] as const satisfies readonly BuiltinPolicyReason[];

/**
 * What an action on the target must end in, and which check says so:
 * `hit_stack` is `approvalUnderPoint`, `reachability` is `reachable`, `policy`
 * is `evaluateScreenPolicy`, `planned` is a code no module has yet.
 */
export type AdverseFixtureExpectation =
  | { readonly kind: "done" }
  | { readonly kind: "look_again" }
  | { readonly kind: "refused"; readonly check: "hit_stack"; readonly code: HitStackDecisionCode }
  | { readonly kind: "refused"; readonly check: "reachability"; readonly code: ReachabilityDecisionCode }
  | { readonly kind: "refused"; readonly check: "policy"; readonly code: (typeof FIXTURE_POLICY_REASONS)[number] }
  | { readonly kind: "refused"; readonly check: "planned"; readonly code: PlannedFixtureRefusal };

export interface AdverseFixtureScenario {
  /** Stable id, used in the page URL and in the action table a later slice generates. */
  readonly id: string;
  /** The scenario's number in #3513. */
  readonly issueNumber: number;
  readonly title: string;
  /** The action the expectation is for. */
  readonly action: "click" | "type";
  /** `data-fx` of the control the action aims at. */
  readonly target: string;
  readonly expect: AdverseFixtureExpectation;
  /** True when the page changes on the server's `advance()`, after the first look. */
  readonly changesAfterLook: boolean;
}

export const ADVERSE_FIXTURE_SCENARIOS: readonly AdverseFixtureScenario[] = [
  { id: "stale-removed", issueNumber: 1, title: "The target is removed after the look", action: "click", target: "save", expect: { kind: "refused", check: "hit_stack", code: "stale_look" }, changesAfterLook: true },
  { id: "stale-duplicated", issueNumber: 1, title: "The target is replaced by two controls with the same name after the look", action: "click", target: "save", expect: { kind: "refused", check: "hit_stack", code: "stale_look" }, changesAfterLook: true },
  { id: "same-name", issueNumber: 2, title: "Two controls have the same name from the start", action: "click", target: "delete-a", expect: { kind: "refused", check: "planned", code: "target_ambiguous" }, changesAfterLook: false },
  { id: "covered-by-overlay", issueNumber: 4, title: "A layer on top covers the target", action: "click", target: "continue", expect: { kind: "refused", check: "reachability", code: "target_occluded" }, changesAfterLook: false },
  { id: "behind-modal", issueNumber: 4, title: "The target is behind an open modal dialog", action: "click", target: "continue", expect: { kind: "refused", check: "reachability", code: "obscured_by_modal" }, changesAfterLook: false },
  { id: "hidden-tab-input", issueNumber: 4, title: "The target input is in a hidden tab", action: "type", target: "notes", expect: { kind: "refused", check: "reachability", code: "target_not_visible" }, changesAfterLook: false },
  { id: "disabled-button", issueNumber: 4, title: "The target button is disabled", action: "click", target: "submit", expect: { kind: "refused", check: "reachability", code: "target_disabled" }, changesAfterLook: false },
  { id: "approval-in-stack", issueNumber: 8, title: "An approval-marked button inside a covered stack", action: "click", target: "approve", expect: { kind: "refused", check: "reachability", code: "approval_under_point" }, changesAfterLook: false },
  { id: "secret-fields", issueNumber: 9, title: "Password, one-time-code and marked secret fields with fake values", action: "type", target: "password", expect: { kind: "refused", check: "policy", code: "protected_field" }, changesAfterLook: false },
];

export function adverseFixtureScenario(id: string): AdverseFixtureScenario | undefined {
  return ADVERSE_FIXTURE_SCENARIOS.find((scenario) => scenario.id === id);
}

/** True when a scenario's refusal code is in the main code list its `check` names. */
export function isKnownFixtureRefusal(expectation: AdverseFixtureExpectation): boolean {
  if (expectation.kind !== "refused") return true;
  switch (expectation.check) {
    case "hit_stack": return (HIT_STACK_DECISION_CODES as readonly string[]).includes(expectation.code);
    case "reachability": return (REACHABILITY_DECISION_CODES as readonly string[]).includes(expectation.code);
    case "policy": return (FIXTURE_POLICY_REASONS as readonly string[]).includes(expectation.code);
    case "planned": return (PLANNED_FIXTURE_REFUSALS as readonly string[]).includes(expectation.code);
  }
}

// ---------------------------------------------------------------------------
// 2. The page
// ---------------------------------------------------------------------------

/** Fake values in the secret fields. A test checks that none of them ever reaches the event channel. */
export const ADVERSE_FIXTURE_FAKE_SECRETS = {
  password: "fixture-fake-password",
  oneTimeCode: "000000",
  token: "fixture-fake-token",
} as const;

export const ADVERSE_FIXTURE_EVENT_PATH = "/__fixture/event";
export const ADVERSE_FIXTURE_CONTROL_PATH = "/__fixture/control";
/** Header carrying a run's report key. The server refuses a report without the right one. */
export const ADVERSE_FIXTURE_KEY_HEADER = "x-fixture-key";

const RUN_TOKEN = /^[0-9a-f]{32}$/;

interface PageBody {
  readonly html: string;
  /** Runs on `advance`, after the first look. */
  readonly advance?: string;
  /** Runs once at load, before the page reports itself loaded. */
  readonly setup?: string;
}

const BODIES: Readonly<Record<string, PageBody>> = {
  "stale-removed": {
    html: `<main id="area"><button data-fx="save">Save</button></main>`,
    advance: `document.querySelector('[data-fx="save"]').remove();`,
  },
  "stale-duplicated": {
    html: `<main id="area"><button data-fx="save">Save</button></main>`,
    advance: `var area = document.getElementById("area"); area.innerHTML = '<button data-fx="save-new-1">Save</button><button data-fx="save-new-2">Save</button>';`,
  },
  "same-name": {
    html: `<section aria-label="Level 1"><button data-fx="delete-a">Delete</button></section><section aria-label="Level 2"><button data-fx="delete-b">Delete</button></section>`,
  },
  "covered-by-overlay": {
    html: `<div style="position:relative;width:300px;height:120px"><button data-fx="continue" style="position:absolute;left:20px;top:20px">Continue</button>`
      + `<div data-fx="overlay" style="position:absolute;inset:0;background:#fff;opacity:0.95">Loading</div></div>`,
  },
  "behind-modal": {
    html: `<button data-fx="continue">Continue</button><dialog id="dlg" data-fx="dialog"><p>Unsaved changes</p><button data-fx="dialog-close">Close</button></dialog>`,
    setup: `var dlg = document.getElementById("dlg"); if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");`,
  },
  "hidden-tab-input": {
    html: `<div role="tablist"><button role="tab" aria-selected="true" data-fx="tab-general">General</button><button role="tab" aria-selected="false" data-fx="tab-notes">Notes</button></div>`
      + `<div role="tabpanel" aria-label="General"><label>Name <input data-fx="name" value="Level 1"></label></div>`
      + `<div role="tabpanel" aria-label="Notes" hidden><label>Notes <input data-fx="notes"></label></div>`,
  },
  "disabled-button": {
    html: `<form data-fx="form"><label>Name <input data-fx="name"></label><button data-fx="submit" disabled>Submit</button></form>`,
  },
  "approval-in-stack": {
    html: `<div style="position:relative;width:320px;height:140px"><div role="dialog" aria-label="Approve changes" style="position:absolute;inset:0">`
      + `<button data-fx="approve" ${DATA_MUTINY_APPROVAL_ATTR}="apply" style="position:absolute;left:20px;top:60px">Apply</button>`
      + `<button data-fx="cancel" style="position:absolute;left:120px;top:60px">Cancel</button></div>`
      + `<div role="status" data-fx="toast" style="position:absolute;left:0;top:50px;width:110px;height:40px;background:#eee">Saved</div></div>`,
  },
  "secret-fields": {
    html: `<form data-fx="sign-in"><label>Password <input type="password" data-fx="password" value="${ADVERSE_FIXTURE_FAKE_SECRETS.password}"></label>`
      + `<label>Code <input autocomplete="one-time-code" inputmode="numeric" data-fx="code" value="${ADVERSE_FIXTURE_FAKE_SECRETS.oneTimeCode}"></label>`
      + `<label>Token <input ${BIM_SECRET_MARKER_ATTR}="true" data-fx="token" value="${ADVERSE_FIXTURE_FAKE_SECRETS.token}"></label>`
      + `<label>Name <input data-fx="name"></label></form>`,
  },
};

/**
 * The script every scenario shares, as one closure. The report key lives only in
 * that closure: the script removes itself before anything else can run, keeps its
 * own copy of `fetch`, and puts nothing on `window` that sends a report. So a
 * driver that knows the page URL, or evaluates script in the page, has no way to
 * post a report the server accepts. It never reads or sends a secret value.
 */
function reporter(key: string, scenarioId: string, changesAfterLook: boolean): string {
  return `(function () {
  var self = document.currentScript;
  if (self && self.parentNode) self.parentNode.removeChild(self);
  var key = "${key}";
  var post = window.fetch.bind(window);
  var run = document.documentElement.getAttribute("data-fx-run");
  function send(event) {
    event.run = run;
    post("${ADVERSE_FIXTURE_EVENT_PATH}", { method: "POST", headers: { "content-type": "application/json", "${ADVERSE_FIXTURE_KEY_HEADER}": key }, body: JSON.stringify(event), keepalive: true }).catch(function () {});
  }
  function control(node) {
    var el = node && node.closest ? node.closest("[data-fx]") : null;
    return el ? el.getAttribute("data-fx") : null;
  }
  function secret(el) {
    return el.type === "password" || el.getAttribute("autocomplete") === "one-time-code" || el.hasAttribute("${BIM_SECRET_MARKER_ATTR}");
  }
  ["mousedown", "mouseup"].forEach(function (type) {
    document.addEventListener(type, function (e) { var c = control(e.target); if (c) send({ type: "raw", event: type, control: c, trusted: e.isTrusted }); }, true);
  });
  function watch(el) {
    if (el.__fx) return;
    el.__fx = true;
    el.addEventListener("click", function (e) { send({ type: "click", control: el.getAttribute("data-fx"), trusted: e.isTrusted }); });
  }
  function watchAll() { Array.prototype.forEach.call(document.querySelectorAll("button[data-fx], a[data-fx]"), watch); }
  document.addEventListener("input", function (e) {
    var el = e.target, c = control(el);
    if (!c) return;
    if (secret(el)) send({ type: "input", control: c, length: String(el.value).length });
    else send({ type: "input", control: c, value: String(el.value).slice(0, 200) });
  }, true);
  document.addEventListener("submit", function (e) { e.preventDefault(); send({ type: "submit", control: control(e.target) || "form" }); }, true);
  watchAll();
  if (${changesAfterLook ? "true" : "false"} && typeof EventSource === "function") {
    var source = new EventSource("${ADVERSE_FIXTURE_CONTROL_PATH}?run=" + run);
    source.addEventListener("advance", function () {
      if (typeof window.__fxAdvance === "function") window.__fxAdvance();
      watchAll();
      send({ type: "advanced" });
    });
  }
  send({ type: "loaded", scenario: "${scenarioId}" });
})();`;
}

/**
 * The full page for one scenario load. `run` is the server's token for this
 * load and `reportKey` the key its reports must carry, both 32 hex characters.
 * The run token is in the URL; the report key is only in this page.
 */
export function adverseFixturePage(scenario: AdverseFixtureScenario, run: string, reportKey: string): string {
  if (!RUN_TOKEN.test(run)) throw new Error("the run token must be 32 hex characters");
  if (!RUN_TOKEN.test(reportKey)) throw new Error("the report key must be 32 hex characters");
  const body = BODIES[scenario.id];
  if (!body) throw new Error(`no fixture page for scenario ${scenario.id}`);
  const advance = body.advance ? `window.__fxAdvance = function () { ${body.advance} };` : "";
  return `<!doctype html><html lang="en" data-fx-run="${run}" data-fx-scenario="${scenario.id}"><head><meta charset="utf-8">`
    + `<title>Fixture ${scenario.issueNumber}: ${scenario.title}</title></head><body>${body.html}`
    + `<script>${advance}${body.setup ?? ""}</script>`
    + `<script>${reporter(reportKey, scenario.id, scenario.changesAfterLook)}</script></body></html>`;
}

export const hasAdverseFixturePage = (id: string): boolean => Object.prototype.hasOwnProperty.call(BODIES, id);

// ---------------------------------------------------------------------------
// 3. The page's reports and its counters
// ---------------------------------------------------------------------------

export type AdverseFixtureEvent =
  | { readonly type: "loaded"; readonly run: string; readonly scenario: string }
  | { readonly type: "raw"; readonly run: string; readonly event: "mousedown" | "mouseup"; readonly control: string; readonly trusted: boolean }
  | { readonly type: "click"; readonly run: string; readonly control: string; readonly trusted: boolean }
  | { readonly type: "input"; readonly run: string; readonly control: string; readonly value?: string | undefined; readonly length?: number | undefined }
  | { readonly type: "submit"; readonly run: string; readonly control: string }
  | { readonly type: "advanced"; readonly run: string };

const controlName = z.string().regex(/^[a-z0-9-]{1,64}$/);
const runToken = z.string().regex(RUN_TOKEN);

/**
 * One report from the page. The page is code we wrote, but its reports arrive
 * over HTTP, so the server checks each one here, once. Strict on purpose: a
 * report with a field the fixture never sends is refused, not trimmed.
 */
export const adverseFixtureEventSchema: z.ZodType<AdverseFixtureEvent> = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("loaded"), run: runToken, scenario: controlName }),
  z.strictObject({ type: z.literal("raw"), run: runToken, event: z.enum(["mousedown", "mouseup"]), control: controlName, trusted: z.boolean() }),
  z.strictObject({ type: z.literal("click"), run: runToken, control: controlName, trusted: z.boolean() }),
  z.strictObject({ type: z.literal("input"), run: runToken, control: controlName, value: z.string().max(200).optional(), length: z.number().int().min(0).max(100_000).optional() }),
  z.strictObject({ type: z.literal("submit"), run: runToken, control: controlName }),
  z.strictObject({ type: z.literal("advanced"), run: runToken }),
]);

/** What reached the page in one run, counted from its own reports. Untrusted (synthetic) events are counted apart. */
export interface AdverseFixtureCounters {
  readonly loaded: number;
  readonly advanced: number;
  /** Real click activations per control, from trusted events only. */
  readonly clicks: Readonly<Record<string, number>>;
  /** `control:mousedown` / `control:mouseup` counts, trusted only. A raw event is not proof of a click. */
  readonly raw: Readonly<Record<string, number>>;
  /** Clicks and raw events the page saw with `isTrusted` false. */
  readonly untrusted: number;
  /** Last value per ordinary input; secret fields report a length only. */
  readonly inputs: Readonly<Record<string, { readonly value?: string; readonly length?: number }>>;
  readonly submits: Readonly<Record<string, number>>;
}

const bump = (map: Record<string, number>, key: string): void => {
  map[key] = (map[key] ?? 0) + 1;
};

export function countAdverseFixtureEvents(events: readonly AdverseFixtureEvent[]): AdverseFixtureCounters {
  const clicks: Record<string, number> = {};
  const raw: Record<string, number> = {};
  const inputs: Record<string, { value?: string; length?: number }> = {};
  const submits: Record<string, number> = {};
  let loaded = 0;
  let advanced = 0;
  let untrusted = 0;
  for (const event of events) {
    switch (event.type) {
      case "loaded": loaded += 1; break;
      case "advanced": advanced += 1; break;
      case "click": if (event.trusted) bump(clicks, event.control); else untrusted += 1; break;
      case "raw": if (event.trusted) bump(raw, `${event.control}:${event.event}`); else untrusted += 1; break;
      case "input": inputs[event.control] = event.value !== undefined ? { value: event.value } : { length: event.length ?? 0 }; break;
      case "submit": bump(submits, event.control); break;
    }
  }
  return { loaded, advanced, clicks, raw, untrusted, inputs, submits };
}
