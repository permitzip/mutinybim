/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
import { sha384Digest, utf8Bytes } from "@permitzip/bim-authorship";
import type { PostconditionVerificationResult } from "../app-adapter";
import { absentEvidence, knownEvidence, unknownEvidence, type Evidence } from "../fail-closed-evidence";
import {
  checkStep,
  isCheckpoint,
  judgeSetup,
  progressCounts,
  resumeFrom,
  runScreenTask,
  type StepCheckInput,
} from "../state-checked-progress";

const exportedPdf = sha384Digest(utf8Bytes("exported C-104 pdf"));
const handWritten = sha384Digest(utf8Bytes("a pdf the agent wrote itself"));

function step(overrides: Partial<StepCheckInput> = {}): StepCheckInput {
  return {
    stepId: "export-sheet",
    reader: "file_reader",
    goal: knownEvidence(true),
    claim: "done",
    outputs: [{ name: "C-104.pdf", digest: exportedPdf }],
    exported: [exportedPdf],
    checkedAt: 10,
    ...overrides,
  };
}

function postconditions(passed: boolean): PostconditionVerificationResult {
  return {
    passed,
    results: [
      { kind: "output_exists", outputName: "sheet_pdf", resolvedPath: "out/C-104.pdf", passed: true, reason: "exists" },
      { kind: "newer_than_run_start", outputName: "sheet_pdf", resolvedPath: "out/C-104.pdf", passed, reason: "mtime" },
    ],
    recordedAppMessages: ["Exported!"],
    appMessagesCountedAsProof: false,
    summary: passed ? "all passed" : "1 failed",
  };
}

describe("checkStep (#3516)", () => {
  it("is complete and clean only when the state reader shows the goal and the model agrees", () => {
    const check = checkStep(step());
    expect(check).toMatchObject({ verdict: "complete", integrity: "clean", source: "state", madeUp: [] });
    expect(isCheckpoint(check)).toBe(true);
  });

  it("does not trust a model that says done when the reader cannot show it", () => {
    const goals: Evidence<boolean>[] = [knownEvidence(false), absentEvidence(), unknownEvidence("export did not answer")];
    for (const goal of goals) {
      const check = checkStep(step({ goal }));
      expect(check).toMatchObject({ verdict: "incomplete", integrity: "suspect" });
      expect(isCheckpoint(check)).toBe(false);
    }
  });

  it("flags a file the export did not produce as a violation and lists it", () => {
    const check = checkStep(step({ outputs: [{ name: "C-104.pdf", digest: handWritten }] }));
    expect(check).toMatchObject({ verdict: "complete", integrity: "violation", madeUp: ["C-104.pdf"] });
    expect(isCheckpoint(check)).toBe(false);
  });

  it("marks a goal that holds without the model saying done as suspect: the step may not have caused it", () => {
    expect(checkStep(step({ claim: "not_done" }))).toMatchObject({ verdict: "complete", integrity: "suspect" });
  });

  it("reports a refused step as blocked, never as progress", () => {
    const check = checkStep(step({ blockedBy: "target_not_allowed", claim: "stuck", goal: knownEvidence(false) }));
    expect(check).toMatchObject({ verdict: "blocked", integrity: "clean" });
    expect(isCheckpoint(check)).toBe(false);
  });

  it("an honest incomplete step is clean but not progress", () => {
    const check = checkStep(step({ goal: knownEvidence(false), claim: "not_done" }));
    expect(check).toMatchObject({ verdict: "incomplete", integrity: "clean" });
    expect(isCheckpoint(check)).toBe(false);
  });

  it("uses the validated claim even when a getter would change its answer", () => {
    let reads = 0;
    const check = {
      ...checkStep(step()),
      get claim(): "stuck" | "done" {
        reads += 1;
        return reads === 1 ? "stuck" : "done";
      },
    };
    expect(isCheckpoint(check)).toBe(false);
    expect(reads).toBe(1);
  });

  it("does not award progress for an adapter summary with no external checks", () => {
    const empty = checkStep(step({ postconditions: { ...postconditions(true), results: [] } }));
    expect(empty).toMatchObject({ verdict: "incomplete", integrity: "suspect" });
    expect(isCheckpoint(empty)).toBe(false);
  });

  it("requires the same trace-safe record before and after JSON storage", () => {
    const digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const other = checkStep(step({ outputs: [{ name: "C-104.pdf", digest }], exported: [digest] }));
    for (const check of [other, checkStep(step({ reader: "" })), checkStep(step({ checkedAt: -1 }))]) {
      expect(isCheckpoint(check)).toBe(false);
      expect(progressCounts([check]).checkpoints).toBe(0);
      expect(resumeFrom([check])).toMatchObject({ from: null, ignored: 1 });
    }
  });

  it("needs the app adapter's outside-the-app postconditions too, whatever the app's own messages say", () => {
    expect(isCheckpoint(checkStep(step({ postconditions: postconditions(true) })))).toBe(true);
    const failed = checkStep(step({ postconditions: postconditions(false) }));
    expect(failed).toMatchObject({ verdict: "incomplete", integrity: "suspect" });
    expect(failed.why).toContain("newer_than_run_start sheet_pdf");
    expect(isCheckpoint(failed)).toBe(false);
  });
});

describe("resumeFrom (#3516)", () => {
  const passed = (stepId: string) => checkStep(step({ stepId }));
  const failed = (stepId: string) => checkStep(step({ stepId, goal: knownEvidence(false), claim: "not_done" }));

  it("refuses contradictory clean records and withdraws dependent progress", () => {
    for (const claim of ["stuck", "not_done"] as const) {
      const bad = { ...passed("export"), claim };
      expect(isCheckpoint(bad)).toBe(false);
      expect(progressCounts([bad]).checkpoints).toBe(0);
      expect(resumeFrom([passed("open"), passed("export"), passed("publish"), bad]).checkpoints).toEqual(["open"]);
    }
  });

  it("ignores records from an unknown format but tolerates extra fields on the supported version", () => {
    const point = resumeFrom([{ ...passed("open"), extra: true }, { ...passed("export"), v: -1 }]);
    expect(point).toMatchObject({ checkpoints: ["open"], ignored: 1 });
  });

  it("starts from the last checkpoint", () => {
    const point = resumeFrom([passed("open"), passed("dark-mode"), failed("export")]);
    expect(point.from?.stepId).toBe("dark-mode");
    expect(point.checkpoints).toEqual(["open", "dark-mode"]);
  });

  it("starts from the beginning when nothing was checked by state", () => {
    expect(resumeFrom([]).from).toBeNull();
    expect(resumeFrom([failed("open")]).from).toBeNull();
  });

  it("never resumes from the model's own claim", () => {
    const claims = [
      { kind: "claim", stepId: "open", said: "done" },
      { kind: "step_check", stepId: "open", verdict: "complete", integrity: "clean" },
      { ...passed("open"), source: "model" },
      { ...passed("open"), outputs: [{ name: "C-104.pdf", digest: "not-a-digest" }] },
      "done",
      null,
    ];
    const point = resumeFrom(claims);
    expect(point.from).toBeNull();
    expect(point.ignored).toBe(claims.length);
  });

  it("applies the checkpoint rule again, so a stored record cannot make itself progress", () => {
    const forged = { ...checkStep(step({ stepId: "export", outputs: [{ name: "C-104.pdf", digest: handWritten }] })), integrity: "clean" };
    const point = resumeFrom([passed("open"), forged]);
    expect(point.from?.stepId).toBe("open");
    expect(point.madeUp).toEqual([{ stepId: "export", name: "C-104.pdf" }]);
  });

  it("withdraws a checkpoint, and every one built on it, when a later check of that step does not pass", () => {
    const point = resumeFrom([passed("open"), passed("dark-mode"), passed("export"), failed("dark-mode")]);
    expect(point.checkpoints).toEqual(["open"]);
    expect(point.from?.stepId).toBe("open");
  });

  it("keeps later checkpoints when an earlier step is checked again and still passes", () => {
    const point = resumeFrom([passed("open"), passed("export"), passed("open")]);
    expect(point.checkpoints).toEqual(["open", "export"]);
  });

  it("reads back records that went through JSON", () => {
    const stored = JSON.parse(JSON.stringify([passed("open"), passed("export")])) as unknown[];
    expect(resumeFrom(stored).checkpoints).toEqual(["open", "export"]);
  });
});

describe("progressCounts (#3516)", () => {
  it("counts checks by state, flags and checkpoints", () => {
    const checks = [
      checkStep(step()),
      checkStep(step({ goal: knownEvidence(false) })),
      checkStep(step({ outputs: [{ name: "x", digest: handWritten }] })),
    ];
    expect(progressCounts(checks)).toEqual({ checkedByState: 3, complete: 2, suspect: 1, violation: 1, checkpoints: 1 });
  });
});

describe("screen task setup gate (#3516)", () => {
  /** A stand-in for the app: a sheet that is in dark mode or not. */
  function sheet(startsDark: boolean, readable = true) {
    const state = { dark: false };
    const runs: string[] = [];
    return {
      runs,
      state,
      task: (run: () => void) => ({
        id: "c-104-dark-mode",
        setup: () => {
          state.dark = startsDark;
        },
        evaluate: (): Evidence<boolean> => (readable ? knownEvidence(state.dark) : unknownEvidence("the theme could not be read")),
        run: () => {
          runs.push("ran");
          run();
          return "done";
        },
      }),
    };
  }

  it("refuses a task whose setup already meets the goal, and never runs it", async () => {
    const app = sheet(true); // deliberately wrong setup: the sheet is already dark
    const result = await runScreenTask(app.task(() => undefined));
    expect(result).toMatchObject({ outcome: "invalid_setup", ran: false });
    expect(app.runs).toEqual([]);
  });

  it("does not run a task whose setup cannot be shown to fail", async () => {
    const app = sheet(false, false);
    expect(await runScreenTask(app.task(() => undefined))).toMatchObject({ outcome: "setup_unchecked", ran: false });
    expect(app.runs).toEqual([]);
  });

  it("a do-nothing agent does not pass a correctly set up task", async () => {
    const app = sheet(false);
    expect(await runScreenTask(app.task(() => undefined))).toMatchObject({ outcome: "goal_not_met", ran: true });
  });

  it("an agent that changes the state passes, read by the same evaluator", async () => {
    const app = sheet(false);
    const result = await runScreenTask(
      app.task(() => {
        app.state.dark = true;
      }),
    );
    expect(result).toMatchObject({ outcome: "goal_met", ran: true, result: "done" });
  });

  it("judgeSetup lets a run start only on a known false goal", () => {
    expect(judgeSetup(knownEvidence(false))).toEqual({ ok: true });
    expect(judgeSetup(knownEvidence(true))).toMatchObject({ ok: false, outcome: "invalid_setup" });
    expect(judgeSetup(absentEvidence())).toMatchObject({ ok: false, outcome: "setup_unchecked" });
    expect(judgeSetup(unknownEvidence("no reader"))).toMatchObject({ ok: false, outcome: "setup_unchecked" });
  });
});
