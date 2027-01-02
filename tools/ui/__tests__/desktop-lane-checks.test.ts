import { describe, expect, it } from "@jest/globals";
import { knownEvidence, unknownEvidence, absentEvidence } from "../fail-closed-evidence";
import {
  checkDetectors,
  checkTeardown,
  disturbanceCountsSchema,
  evaluateLane,
  evaluateLaneRow,
  formatTeardown,
  type DisturbanceCounts,
  type Inventory,
} from "../desktop-lane-checks";

const allSeen: DisturbanceCounts = {
  stray_key: knownEvidence(1),
  pointer_move: knownEvidence(3),
  focus_change: knownEvidence(1),
  clipboard_write: knownEvidence(1),
};

const quiet: DisturbanceCounts = {
  stray_key: knownEvidence(0),
  pointer_move: knownEvidence(0),
  focus_change: knownEvidence(0),
  clipboard_write: knownEvidence(0),
};

describe("positive control first (#3513)", () => {
  it("passes when the sentinel recorded every planted disturbance", () => {
    expect(checkDetectors(allSeen)).toEqual({ status: "pass" });
  });

  it("fails as detector_broken when any kind was not recorded, unknown or missing", () => {
    expect(checkDetectors({ ...allSeen, clipboard_write: knownEvidence(0) })).toEqual({
      status: "fail",
      code: "detector_broken",
      missed: ["clipboard_write"],
    });
    const { focus_change: _dropped, ...noFocus } = allSeen;
    expect(checkDetectors({ ...noFocus, stray_key: unknownEvidence("hook not installed") })).toMatchObject({
      missed: ["stray_key", "focus_change"],
    });
  });

  it("reports no rows at all when a detector is broken, even rows that look clean", () => {
    const lane = evaluateLane({ ...allSeen, pointer_move: absentEvidence() }, [{ name: "open file", outside: quiet }]);
    expect(lane).toEqual({ status: "detector_broken", missed: ["pointer_move"], rows: [] });
  });
});

describe("unknown is a failure (#3513)", () => {
  it("passes a row only when every kind was measured as zero", () => {
    expect(evaluateLaneRow({ name: "read tree", outside: quiet })).toEqual({ name: "read tree", status: "pass" });
  });

  it("fails an unmeasured kind as unmeasured, never as a pass", () => {
    expect(evaluateLaneRow({ name: "r", outside: { ...quiet, focus_change: unknownEvidence("timed out") } })).toEqual({
      name: "r",
      status: "fail",
      code: "unmeasured",
      kinds: ["focus_change"],
    });
    const { clipboard_write: _dropped, ...partial } = quiet;
    expect(evaluateLaneRow({ name: "r", outside: partial })).toMatchObject({ code: "unmeasured", kinds: ["clipboard_write"] });
  });

  it("fails a measured disturbance, and reports unmeasured before disturbed", () => {
    expect(evaluateLaneRow({ name: "r", outside: { ...quiet, stray_key: knownEvidence(2) } })).toMatchObject({
      code: "disturbed",
      kinds: ["stray_key"],
    });
    expect(
      evaluateLaneRow({ name: "r", outside: { ...quiet, stray_key: knownEvidence(2), pointer_move: unknownEvidence("x") } }),
    ).toMatchObject({ code: "unmeasured", kinds: ["pointer_move"] });
  });

  it("fails the lane when any row fails", () => {
    const lane = evaluateLane(allSeen, [
      { name: "a", outside: quiet },
      { name: "b", outside: { ...quiet, pointer_move: knownEvidence(1) } },
    ]);
    expect(lane.status).toBe("fail");
    expect(lane.rows.map((r) => r.status)).toEqual(["pass", "fail"]);
  });

  it("checks detector records from outside with a schema", () => {
    expect(disturbanceCountsSchema.safeParse(JSON.parse(JSON.stringify(allSeen))).success).toBe(true);
    expect(disturbanceCountsSchema.safeParse({ stray_key: { state: "known", value: -1 } }).success).toBe(false);
  });
});

const before: Inventory = {
  complete: true,
  processes: [
    { pid: 100, startTimeMs: 1_000, image: "explorer.exe" },
    { pid: 200, startTimeMs: 2_000, image: "node.exe" },
  ],
  tempEntries: ["run.lock"],
  listeningPorts: [{ protocol: "tcp", port: 3491 }],
};

describe("teardown inventory (#3513)", () => {
  it("passes when nothing new outlived the run, and ignores what went away", () => {
    const after: Inventory = { ...before, processes: [before.processes[0] as Inventory["processes"][number]] };
    expect(checkTeardown(before, after)).toEqual({ status: "pass" });
  });

  it("catches a planted leftover process, temp entry and port", () => {
    const after: Inventory = {
      ...before,
      processes: [...before.processes, { pid: 300, startTimeMs: 5_000, image: "helper.exe" }],
      tempEntries: [...before.tempEntries, "shot-1.png"],
      listeningPorts: [...before.listeningPorts, { protocol: "tcp", port: 9222 }],
    };
    const check = checkTeardown(before, after);
    expect(check).toEqual({
      status: "fail",
      code: "leftovers",
      leftovers: {
        processes: [{ pid: 300, startTimeMs: 5_000, image: "helper.exe" }],
        tempEntries: ["shot-1.png"],
        listeningPorts: [{ protocol: "tcp", port: 9222 }],
      },
    });
    expect(formatTeardown(check)).toBe(
      "Teardown: process helper.exe (300), temp entry shot-1.png, tcp port 9222 outlived the run.",
    );
  });

  it("treats a reused process id with a new start time as a new process", () => {
    const after: Inventory = { ...before, processes: [before.processes[0] as Inventory["processes"][number], { pid: 200, startTimeMs: 9_000, image: "node.exe" }] };
    expect(checkTeardown(before, after)).toMatchObject({ code: "leftovers", leftovers: { processes: [{ pid: 200, startTimeMs: 9_000 }] } });
  });

  it("does not take a same-named process for an old one", () => {
    const after: Inventory = { ...before, processes: [...before.processes, { pid: 201, startTimeMs: 2_000, image: "node.exe" }] };
    expect(checkTeardown(before, after)).toMatchObject({ code: "leftovers" });
  });

  it("fails as unproven when either inventory is incomplete", () => {
    expect(checkTeardown({ ...before, complete: false }, before)).toEqual({
      status: "fail",
      code: "inventory_incomplete",
      which: ["before"],
    });
    expect(formatTeardown(checkTeardown(before, { ...before, complete: false }))).toBe(
      "Teardown: unproven, the inventory after the run was incomplete.",
    );
  });

  it("refuses a damaged record instead of treating it as empty", () => {
    expect(checkTeardown(before, { complete: true, processes: "none" })).toMatchObject({ code: "invalid_record" });
    expect(checkTeardown({}, before)).toMatchObject({ code: "invalid_record" });
  });
});
