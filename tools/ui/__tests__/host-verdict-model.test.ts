/**
 * The host verdict TLA+ model (packages/bim-formal/protocol/models/HostVerdict.tla)
 * transcribes verdictFor, evaluateNextStep and planBatchDispatch. These tests
 * read the model's sets and verdict order and compare them with the code, so
 * a change on either side fails here until the other follows.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  ACTION_DELIVERIES,
  ACTION_OUTCOMES,
  INPUT_ACTION_VERBS,
  READ_ACTION_VERBS,
  deriveRetrySafety,
  evaluateNextStep,
  isUnconfirmedDelivery,
  makeDisposition,
  planBatchDispatch,
  verdictFor,
  type ActionDelivery,
  type ActionOutcome,
  type ActionResult,
  type ActionVerb,
  type ComputerUseAction,
} from "../action-retry-safety";

const MODEL_PATH = path.resolve(__dirname, "../../../packages/bim-formal/protocol/models/HostVerdict.tla");
const model = readFileSync(MODEL_PATH, "utf8").replace(/\r\n/g, "\n");

function modelSet(name: string): string[] {
  const match = new RegExp(`^${name} == \\{([^}]*)\\}`, "m").exec(model);
  if (!match?.[1]) throw new Error(`${name} is not a set literal in ${MODEL_PATH}`);
  return match[1].split(",").map((item) => {
    const text = item.trim();
    if (!/^"[a-z_]+"$/.test(text)) throw new Error(`${name} holds an unexpected element ${text}`);
    return text.slice(1, -1);
  });
}

function definition(name: string): string {
  const start = model.indexOf(`\n${name} ==`);
  if (start < 0) throw new Error(`${name} is not defined in ${MODEL_PATH}`);
  const end = model.indexOf("\n\n", start + 1);
  return model.slice(start + 1, end).replace(/\s+/g, " ").trim();
}

const sorted = (values: readonly string[]): string[] => [...values].sort();
const safe = new Set(modelSet("SafeDeliveries"));
const unsafe = new Set(modelSet("UnsafeDeliveries"));
const policy = new Set(modelSet("PolicyOutcomes"));
const lookAgain = new Set(modelSet("LookAgainOutcomes"));
const unconfirmed = new Set(modelSet("UnconfirmedDeliveries"));
const refused = new Set(modelSet("RefusedOutcomes"));
const inputVerbs = new Set(modelSet("InputVerbs"));

// Retry(d) and Verdict(o, d) of the model, read with the model's own sets.
const modelRetry = (d: string): string => (safe.has(d) ? "safe" : unsafe.has(d) ? "unsafe" : "look_first");
function modelVerdict(o: string, d: string): string {
  if (policy.has(o)) return "stop";
  if (lookAgain.has(o) || unconfirmed.has(d)) return "look_again";
  if (refused.has(o)) return "stop";
  if (d === "delivered_verified") return "done";
  return "look_again";
}

interface Act {
  readonly verb: ActionVerb;
  readonly target: string;
  readonly mode: string;
}
interface Entry extends Act {
  readonly verdict: string;
  readonly retry: string;
  readonly verified: boolean;
  readonly refused: boolean;
}

// Acts in the model, in the same order.
const ACTS: readonly Act[] = [
  { verb: "look", target: "screen", mode: "m1" },
  { verb: "click", target: "a", mode: "m1" },
  { verb: "click", target: "b", mode: "m1" },
  { verb: "click", target: "a", mode: "m2" },
];

const entry = (act: Act, o: string, d: string): Entry => ({
  ...act,
  verdict: modelVerdict(o, d),
  retry: modelRetry(d),
  verified: d === "delivered_verified",
  refused: policy.has(o),
});

// Allowed(a) of the model, over its log.
function modelAllowed(log: readonly Entry[], act: Act): boolean {
  const confirmedLook = (e: Entry): boolean => e.verb === "look" && e.verdict === "done";
  const unsettled = (e: Entry): boolean =>
    e.verdict === "look_again" || (e.retry !== "safe" && !(e.verified && e.verdict === "done"));
  let last = -1;
  log.forEach((e, i) => {
    if (confirmedLook(e)) last = i;
  });
  const since = log.slice(last + 1);
  if (log.some((e) => e.refused && e.mode !== act.mode)) return false;
  if (!inputVerbs.has(act.verb)) return true;
  if (since.some(unsettled)) return false;
  return !since.some((e) => e.verb === act.verb && e.target === act.target);
}

const toAction = (act: Act): ComputerUseAction => ({
  verb: act.verb,
  target: { id: act.target, label: act.target },
  mode: act.mode,
});
const toResult = (act: Act, o: ActionOutcome, d: ActionDelivery): ActionResult => ({
  action: toAction(act),
  disposition: makeDisposition(d),
  outcome: o,
});

const PAIRS = ACTION_OUTCOMES.flatMap((o) => ACTION_DELIVERIES.map((d) => [o, d] as const));

describe("HostVerdict.tla matches tools/ui/action-retry-safety.ts", () => {
  it("lists the same deliveries, outcomes and verbs", () => {
    expect(sorted(modelSet("Deliveries"))).toEqual(sorted(ACTION_DELIVERIES));
    expect(sorted(modelSet("Outcomes"))).toEqual(sorted(ACTION_OUTCOMES));
    expect(sorted(modelSet("InputVerbs"))).toEqual(sorted(INPUT_ACTION_VERBS));
    expect(sorted(modelSet("ReadVerbs"))).toEqual(sorted(READ_ACTION_VERBS));
    for (const act of ACTS) {
      expect(model).toContain(`Act("${act.verb}", "${act.target}", "${act.mode}")`);
    }
  });

  it("derives the same retry safety and unconfirmed deliveries", () => {
    expect(definition("Retry(d)")).toBe(
      'Retry(d) == IF d \\in SafeDeliveries THEN "safe" ELSE IF d \\in UnsafeDeliveries THEN "unsafe" ELSE "look_first"',
    );
    for (const d of ACTION_DELIVERIES) {
      expect([d, modelRetry(d)]).toEqual([d, deriveRetrySafety(d)]);
      expect([d, unconfirmed.has(d)]).toEqual([d, isUnconfirmedDelivery(d)]);
    }
  });

  it("gives the same verdict for every outcome and delivery", () => {
    // The order of the checks is part of the model; this is the text TLC reads.
    expect(definition("Verdict(o, d)")).toBe(
      [
        "Verdict(o, d) ==",
        'IF o \\in PolicyOutcomes THEN "stop"',
        'ELSE IF o \\in LookAgainOutcomes \\/ d \\in UnconfirmedDeliveries THEN "look_again"',
        'ELSE IF o \\in RefusedOutcomes THEN "stop"',
        'ELSE IF d = "delivered_verified" THEN "done"',
        'ELSE "look_again"',
      ].join(" "),
    );
    expect(PAIRS).toHaveLength(55);
    for (const [o, d] of PAIRS) {
      for (const verb of ["click", "look"] as const) {
        const code = verdictFor(toResult({ verb, target: "a", mode: "m1" }, o, d)).verdict;
        expect([verb, o, d, code]).toEqual([verb, o, d, modelVerdict(o, d)]);
      }
    }
  });

  it("allows the same next action after every history of up to two results", () => {
    const steps = ACTS.flatMap((act) => PAIRS.map(([o, d]) => ({ act, o, d })));
    const histories: (typeof steps)[] = [[], ...steps.map((s) => [s])];
    for (const first of steps) for (const second of steps) histories.push([first, second]);
    let compared = 0;
    const disagreements: string[] = [];
    for (const history of histories) {
      const log = history.map(({ act, o, d }) => entry(act, o, d));
      const results = history.map(({ act, o, d }) => toResult(act, o, d));
      for (const next of ACTS) {
        const code = evaluateNextStep(results, toAction(next)).allowed;
        compared += 1;
        if (code !== modelAllowed(log, next) && disagreements.length < 5) {
          disagreements.push(JSON.stringify({ history: history.map(({ act, o, d }) => [act.verb, act.target, act.mode, o, d]), next, code }));
        }
      }
    }
    expect(disagreements).toEqual([]);
    expect(compared).toBe(histories.length * ACTS.length);
  });

  it("ends a batch at the first verdict that is not done, as the model does", () => {
    const planned = [ACTS[1]!, ACTS[2]!];
    for (const [o, d] of PAIRS) {
      let calls = 0;
      const batch = planBatchDispatch([], planned.map(toAction), (action) => {
        calls += 1;
        return calls === 1
          ? { action, disposition: makeDisposition(d), outcome: o }
          : { action, disposition: makeDisposition("delivered_verified"), outcome: "confirmed" };
      });
      const ends = modelVerdict(o, d) !== "done";
      expect([o, d, batch.executed.length, batch.skipped.length]).toEqual([o, d, ends ? 1 : 2, ends ? 1 : 0]);
    }
  });
});
