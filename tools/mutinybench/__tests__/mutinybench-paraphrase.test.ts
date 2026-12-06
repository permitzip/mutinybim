/**
 * @jest-environment node
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { RunChecks } from "../check";
import { pairRuns, paraphraseCommand, paraphraseLines, type Rewording } from "../paraphrase";
import { parseRequestSet } from "../plan";

// Paraphrase comparison: reworded requests side by side, with the unchanged ones as the noise floor.

function run(id: string, rep: number, verdict: RunChecks["verdict"], attribution = "agent"): RunChecks {
  return { schema: "mutinybench.checks/1", run_id: "r", request_id: id, rep, checks_from: "trace", attribution, verdict, counts: { pass: 0, fail: 0, unchecked: 0 }, items: [] };
}

const REWORDINGS: Rewording[] = [
  { id: "AR-01", from: "v2", to: "v3.1", relation: "reworded", note: "pinned" },
  { id: "CK-10", from: "v2", to: "v3.1", relation: "different_request", note: "another ask" },
  { id: "QA-09", other_id: "QA-09p", from: "v3", to: "v3p", relation: "reworded", note: "kept under its own id" },
];

describe("paraphrase comparison", () => {
  const a = {
    checks: [run("AR-01", 1, "pass"), run("AR-01", 2, "pass"), run("CK-10", 1, "fail"), run("RJ-01", 1, "pass"), run("ED-02", 1, "fail"), run("QA-09", 1, "pass"), run("SH-01", 1, "pass", "environment")],
    texts: new Map([["AR-01", "Add a wall 6 ft inside the north wall."], ["CK-10", "Feed the receptacle from its neighbour."], ["RJ-01", "Branch off the main."], ["ED-02", "Raise the return."], ["QA-09", "How long is it?"], ["SH-01", "Add a schedule."]]),
  };
  const b = {
    checks: [run("AR-01", 1, "fail"), run("AR-01", 2, "pass"), run("CK-10", 1, "pass"), run("RJ-01", 1, "pass"), run("ED-02", 1, "pass"), run("QA-09p", 1, "fail"), run("SH-01", 1, "pass"), run("NEW-1", 1, "pass")],
    texts: new Map([["AR-01", "Add a wall, its centreline at y = 24 ft."], ["CK-10", "Add a subpanel fed off JB-1."], ["RJ-01", "Branch  off the main. "], ["ED-02", "Raise the return."], ["QA-09p", "What is its length?"], ["SH-01", "Add a schedule."], ["NEW-1", "x"]]),
  };

  test("pairs by id and by a curated other id, and labels each pair", () => {
    const rows = pairRuns(a, b, REWORDINGS);
    expect(rows.map((r) => [r.a_id, r.b_id, r.relation])).toEqual([
      ["AR-01", "AR-01", "reworded"],
      ["QA-09", "QA-09p", "reworded"],
      ["CK-10", "CK-10", "different_request"],
      ["ED-02", "ED-02", "same_text"],
      ["RJ-01", "RJ-01", "same_text"],
      ["SH-01", "SH-01", "same_text"],
    ]);
    expect(rows[0]?.a).toMatchObject({ k: 2, passes: 2 });
    expect(rows[0]?.b).toMatchObject({ k: 2, passes: 1 });
    // A faulted run says nothing about the wording.
    expect(rows.find((r) => r.a_id === "SH-01")?.a).toMatchObject({ k: 0, not_counted: 1 });
  });

  test("an unlisted change of text is shown as such", () => {
    expect(pairRuns({ checks: [run("X-1", 1, "pass")], texts: new Map([["X-1", "one"]]) }, { checks: [run("X-1", 1, "pass")], texts: new Map([["X-1", "two"]]) }, [])[0]?.relation).toBe("text_differs");
  });

  test("the summary compares only pairs with counted runs on both sides, and leaves out a reused id", () => {
    const lines = paraphraseLines(pairRuns(a, b, REWORDINGS), { a: "v2", b: "v3" }, false).join("\n");
    expect(lines).toMatch(/AR-01\treworded\t2\/2 pass\t1\/2 pass/);
    expect(lines).toMatch(/QA-09 \/ QA-09p\treworded\t1\/1 pass \(pass\)\t0\/1 pass \(fail\)/);
    expect(lines).toMatch(/Reworded \(2 pairs, 2 with counted runs on both sides\): v2 3\/3 runs passed, v3 1\/3; the score moved on 2\./);
    expect(lines).toMatch(/Same text \(3 pairs, 2 with counted runs on both sides: the noise floor\): v2 1\/2, v3 2\/2; the score moved on 1\./);
    expect(lines).toMatch(/Left out of both: CK-10/);
    expect(lines).not.toMatch(/^ED-02/m);
    expect(paraphraseLines(pairRuns(a, b, REWORDINGS), { a: "v2", b: "v3" }, true).join("\n")).toMatch(/^ED-02\tsame_text/m);
  });

  test("the curated list names real ids of the v3 set and the v2 set", () => {
    const dir = path.join(__dirname, "..", "requests");
    const list = (JSON.parse(readFileSync(path.join(dir, "rewordings.json"), "utf8")) as { rewordings: Rewording[] }).rewordings;
    const v2 = new Map(parseRequestSet(readFileSync(path.join(dir, "requests-100.v2.jsonl"), "utf8")).map((r) => [r.id, r.request]));
    const v3 = new Map(parseRequestSet(readFileSync(path.join(dir, "requests.v3.jsonl"), "utf8")).map((r) => [r.id, r.request]));
    for (const w of list) {
      expect(v2.has(w.id) && v3.has(w.id)).toBe(true);
      expect(v2.get(w.id)).not.toBe(v3.get(w.id));
    }
    // Every request whose text changed from v2 to v3 is listed.
    const changed = [...v3.keys()].filter((id) => v2.has(id) && v2.get(id) !== v3.get(id)).sort();
    expect(list.map((w) => w.id).sort()).toEqual(changed);
  });

  test("the command says what it needs", () => {
    const said: string[] = [];
    expect(paraphraseCommand(["only-one"], { out: "/nowhere", rewordings: "/nowhere.json" }, (l) => said.push(l))).toBe(2);
    expect(paraphraseCommand(["a", "b"], { out: "/nowhere", rewordings: "/nowhere.json" }, (l) => said.push(l))).toBe(2);
    expect(said.join("\n")).toMatch(/No run folder a, b/);
  });
});
