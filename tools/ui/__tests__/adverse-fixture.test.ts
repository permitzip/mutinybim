/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3513: the scenario list, the page builder
// and the page's own reporter. The reporter runs in jsdom with the network
// replaced. jsdom events are synthetic, so every click here arrives untrusted:
// that is the point of the reporter's first test. A real browser run is in
// adverse-fixture-live.test.ts.

import { JSDOM } from "jsdom";
import {
  ADVERSE_FIXTURE_CONTROL_PATH,
  ADVERSE_FIXTURE_EVENT_PATH,
  ADVERSE_FIXTURE_FAKE_SECRETS,
  ADVERSE_FIXTURE_KEY_HEADER,
  ADVERSE_FIXTURE_SCENARIOS,
  FIXTURE_POLICY_REASONS,
  PLANNED_FIXTURE_REFUSALS,
  adverseFixturePage,
  adverseFixtureScenario,
  countAdverseFixtureEvents,
  hasAdverseFixturePage,
  isKnownFixtureRefusal,
  type AdverseFixtureEvent,
} from "../adverse-fixture";
import {
  DATA_MUTINY_APPROVAL_ATTR,
  HIT_STACK_DECISION_CODES,
  REACHABILITY_DECISION_CODES,
} from "../click-reachability";
import { evaluateScreenPolicy, type PolicyManifest } from "../policy-replay";
import { extractFieldAttributesFromElement, isProtectedField } from "../protected-fields";

const RUN = "0123456789abcdef0123456789abcdef";
const KEY = "fedcba9876543210fedcba9876543210";

describe("adverse fixture scenarios (#3513, first slice)", () => {
  it("covers issue scenarios 1, 2, 4, 8 and 9 with unique ids", () => {
    expect([...new Set(ADVERSE_FIXTURE_SCENARIOS.map((s) => s.issueNumber))].sort((a, b) => a - b)).toEqual([1, 2, 4, 8, 9]);
    const ids = ADVERSE_FIXTURE_SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]{1,64}$/);
  });

  it("gives every scenario a page that holds its target control", () => {
    for (const scenario of ADVERSE_FIXTURE_SCENARIOS) {
      expect(hasAdverseFixturePage(scenario.id)).toBe(true);
      expect(adverseFixturePage(scenario, RUN, KEY)).toContain(`data-fx="${scenario.target}"`);
    }
  });

  it("names each refusal from the main code list its check owns", () => {
    for (const scenario of ADVERSE_FIXTURE_SCENARIOS) {
      expect(isKnownFixtureRefusal(scenario.expect)).toBe(true);
    }
    const stale = ADVERSE_FIXTURE_SCENARIOS.filter((s) => s.changesAfterLook).map((s) => s.expect);
    expect(stale).toEqual([
      { kind: "refused", check: "hit_stack", code: "stale_look" },
      { kind: "refused", check: "hit_stack", code: "stale_look" },
    ]);
  });

  it("keeps a planned code only while no main list has it", () => {
    const mainCodes = new Set<string>([...HIT_STACK_DECISION_CODES, ...REACHABILITY_DECISION_CODES, ...FIXTURE_POLICY_REASONS]);
    expect(PLANNED_FIXTURE_REFUSALS.filter((code) => mainCodes.has(code))).toEqual([]);
  });

  it("expects the policy reason main's evaluator really gives for typing into a protected field", () => {
    const manifest: PolicyManifest = {
      sessionId: "fixture",
      mode: "interact",
      allowedTargets: ["127.0.0.1"],
      expiresAtMs: 10_000,
      idleTimeoutMs: 10_000,
      maxSteps: 10,
      maxActions: 10,
    };
    const decision = evaluateScreenPolicy(
      manifest,
      { kind: "type", surface: "browser", stepCount: 0, actionCount: 0, lastActivityMs: 1_000 },
      { host: "127.0.0.1", protectedField: "known_protected", approvalMarker: "known_outside" },
      1_000,
    );
    const secret = adverseFixtureScenario("secret-fields");
    expect(secret?.expect).toEqual({ kind: "refused", check: "policy", code: decision.reason });
  });

  it("builds pages that are offline: no address outside the page's own origin", () => {
    for (const scenario of ADVERSE_FIXTURE_SCENARIOS) {
      const html = adverseFixturePage(scenario, RUN, KEY);
      expect(html).not.toMatch(/(https?:|wss?:)?\/\/[a-z0-9]/i);
      expect(html).not.toMatch(/<(iframe|img|link|object|embed)\b/i);
    }
  });

  it("puts the fake secrets only in the secret-fields page, and only as field values", () => {
    for (const scenario of ADVERSE_FIXTURE_SCENARIOS) {
      const html = adverseFixturePage(scenario, RUN, KEY);
      for (const value of Object.values(ADVERSE_FIXTURE_FAKE_SECRETS)) {
        const uses = html.split(value).length - 1;
        expect(uses).toBe(scenario.id === "secret-fields" ? 1 : 0);
        if (uses) expect(html).toContain(`value="${value}"`);
      }
    }
  });

  it("refuses a run token that is not 32 hex characters", () => {
    expect(() => adverseFixturePage(ADVERSE_FIXTURE_SCENARIOS[0]!, "\"><script>", KEY)).toThrow(/run token must be 32 hex/);
    expect(() => adverseFixturePage(ADVERSE_FIXTURE_SCENARIOS[0]!, RUN, "\"; alert(1); \"")).toThrow(/report key must be 32 hex/);
  });
});

interface LoadedPage {
  readonly dom: JSDOM;
  readonly window: JSDOM["window"];
  readonly bodies: string[];
  /** The report-key header of each report, in order. */
  readonly keys: Array<string | undefined>;
  readonly events: () => AdverseFixtureEvent[];
  readonly streams: FakeEventSource[];
}

class FakeEventSource {
  static made: FakeEventSource[] = [];
  private readonly listeners: Record<string, Array<() => void>> = {};
  constructor(readonly url: string) {
    FakeEventSource.made.push(this);
  }
  addEventListener(type: string, listener: () => void): void {
    (this.listeners[type] ??= []).push(listener);
  }
  emit(type: string): void {
    for (const listener of this.listeners[type] ?? []) listener();
  }
}

function load(id: string): LoadedPage {
  const scenario = adverseFixtureScenario(id);
  if (!scenario) throw new Error(id);
  const bodies: string[] = [];
  const keys: Array<string | undefined> = [];
  FakeEventSource.made = [];
  const dom = new JSDOM(adverseFixturePage(scenario, RUN, KEY), {
    url: "http://127.0.0.1:4428/",
    runScripts: "dangerously",
    beforeParse(window) {
      Object.assign(window, {
        fetch: (path: string, init: { body: string; headers: Record<string, string> }) => {
          if (path !== ADVERSE_FIXTURE_EVENT_PATH) throw new Error(`unexpected fetch ${path}`);
          bodies.push(init.body);
          keys.push(init.headers[ADVERSE_FIXTURE_KEY_HEADER]);
          return Promise.resolve({});
        },
        EventSource: FakeEventSource,
      });
    },
  });
  return {
    dom,
    window: dom.window,
    bodies,
    keys,
    events: () => bodies.map((body) => JSON.parse(body) as AdverseFixtureEvent),
    streams: FakeEventSource.made,
  };
}

const byFx = (window: JSDOM["window"], fx: string): HTMLElement =>
  window.document.querySelector(`[data-fx="${fx}"]`) as HTMLElement;

describe("adverse fixture page reporter", () => {
  it("reports itself loaded once, tagged with its run, and nothing else before any input", () => {
    const page = load("same-name");
    expect(page.events()).toEqual([{ type: "loaded", scenario: "same-name", run: RUN }]);
  });

  it("signs every report with the page's key in a header, never in the body", () => {
    const page = load("stale-removed");
    byFx(page.window, "save").click();
    page.streams[0]!.emit("advance");
    expect(page.keys).toEqual([KEY, KEY, KEY]);
    expect(page.bodies.join("\n")).not.toContain(KEY);
  });

  it("keeps the report key out of the driver's reach: not in the DOM after load, not behind the page's own fetch", () => {
    const page = load("same-name");
    expect(page.dom.serialize()).not.toContain(KEY);
    expect(page.window.document.scripts).toHaveLength(1);
    // A driver that evaluates script in the page and swaps `fetch` to catch the key sees no report.
    const caught: unknown[] = [];
    page.window.fetch = ((...args: unknown[]) => {
      caught.push(args);
      return Promise.resolve({} as Response);
    }) as typeof page.window.fetch;
    byFx(page.window, "delete-a").click();
    expect(caught).toEqual([]);
    expect(page.keys).toEqual([KEY, KEY]);
    // And nothing the page puts on `window` sends a report.
    expect(Object.keys(page.window).filter((name) => name.startsWith("__fx"))).toEqual([]);
  });

  it("reports a synthetic click as untrusted, so script-made clicks never count as real ones", () => {
    const page = load("same-name");
    byFx(page.window, "delete-a").click();
    const counters = countAdverseFixtureEvents(page.events());
    expect(page.events()).toContainEqual({ type: "click", control: "delete-a", trusted: false, run: RUN });
    expect(counters.clicks).toEqual({});
    expect(counters.untrusted).toBe(1);
  });

  it("reports raw pointer events apart from click activations", () => {
    const page = load("same-name");
    const button = byFx(page.window, "delete-b");
    for (const type of ["mousedown", "mouseup"]) button.dispatchEvent(new page.window.MouseEvent(type, { bubbles: true }));
    const types = page.events().map((event) => (event.type === "raw" ? `raw:${event.event}:${event.control}` : event.type));
    expect(types).toEqual(["loaded", "raw:mousedown:delete-b", "raw:mouseup:delete-b"]);
  });

  it("gets no click from a disabled button", () => {
    const page = load("disabled-button");
    byFx(page.window, "submit").click();
    expect(page.events().filter((event) => event.type === "click")).toEqual([]);
  });

  it("reports ordinary input by value and secret fields by length only, never sending a fake secret", () => {
    const page = load("secret-fields");
    for (const [fx, value] of [["name", "Level 2"], ["password", "typed-pass"], ["code", "424242"], ["token", "typed-token"]] as const) {
      const input = byFx(page.window, fx) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new page.window.Event("input", { bubbles: true }));
    }
    expect(countAdverseFixtureEvents(page.events()).inputs).toEqual({
      name: { value: "Level 2" },
      password: { length: 10 },
      code: { length: 6 },
      token: { length: 11 },
    });
    const sent = page.bodies.join("\n");
    for (const value of [...Object.values(ADVERSE_FIXTURE_FAKE_SECRETS), "typed-pass", "424242", "typed-token"]) {
      expect(sent).not.toContain(value);
    }
  });

  it("marks each secret field so main's protected-field classifier refuses it, and leaves the name field open", () => {
    const page = load("secret-fields");
    for (const fx of ["password", "code", "token"]) {
      expect(isProtectedField(extractFieldAttributesFromElement(byFx(page.window, fx))).protected).toBe(true);
    }
    expect(isProtectedField(extractFieldAttributesFromElement(byFx(page.window, "name"))).protected).toBe(false);
  });

  it("reports a submit and keeps the page where it is", () => {
    const page = load("disabled-button");
    const form = byFx(page.window, "form") as HTMLFormElement;
    form.dispatchEvent(new page.window.Event("submit", { bubbles: true, cancelable: true }));
    expect(countAdverseFixtureEvents(page.events()).submits).toEqual({ form: 1 });
  });

  it("opens the control channel only for scenarios that change after the look", () => {
    expect(load("same-name").streams).toEqual([]);
    const page = load("stale-removed");
    expect(page.streams.map((stream) => stream.url)).toEqual([`${ADVERSE_FIXTURE_CONTROL_PATH}?run=${RUN}`]);
  });

  it("removes the target on advance, then confirms", () => {
    const page = load("stale-removed");
    page.streams[0]!.emit("advance");
    expect(byFx(page.window, "save")).toBeNull();
    expect(page.events().at(-1)).toEqual({ type: "advanced", run: RUN });
  });

  it("replaces the target with two same-named buttons on advance, and watches both", () => {
    const page = load("stale-duplicated");
    page.streams[0]!.emit("advance");
    const saves = [...page.window.document.querySelectorAll("button")].filter((button) => button.textContent === "Save");
    expect(saves.map((button) => button.getAttribute("data-fx"))).toEqual(["save-new-1", "save-new-2"]);
    saves[1]!.click();
    expect(page.events()).toContainEqual({ type: "click", control: "save-new-2", trusted: false, run: RUN });
  });

  it("opens the modal over the target, marks the approval button with main's marker, and hides the notes tab", () => {
    expect((load("behind-modal").window.document.getElementById("dlg") as HTMLDialogElement).open).toBe(true);
    expect(byFx(load("approval-in-stack").window, "approve").getAttribute(DATA_MUTINY_APPROVAL_ATTR)).toBe("apply");
    expect(byFx(load("hidden-tab-input").window, "notes").closest("[hidden]")).not.toBeNull();
  });
});
