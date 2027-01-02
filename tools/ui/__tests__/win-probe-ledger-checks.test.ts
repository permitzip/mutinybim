/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  checkCommittedCaptures,
  checkLedgerCaptures,
  checkLedgerCitations,
  diffNormalizedTwins,
  findLedgerCitations,
  normalizedTwinPath,
} from "../win-probes/ledger-checks";
import {
  redactWindowsProbeCapture,
  serializeNormalizedTwin,
  validateFindingsLedger,
  type FindingsLedger,
  type FindingsLedgerRow,
  type ProbeId,
} from "../win-probes/probe-corpus";

const TOOLS_UI_DIR = path.resolve(__dirname, "..");
const WIN_PROBES_DIR = path.join(TOOLS_UI_DIR, "win-probes");

function loadRepoLedger(): FindingsLedger {
  const result = validateFindingsLedger(JSON.parse(readFileSync(path.join(WIN_PROBES_DIR, "ledger.json"), "utf8")));
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result.ledger;
}

/** The repository ledger with every row deferred, so fixture tests do not depend on which rows are measured. */
function deferredLedger(): FindingsLedger {
  const ledger = loadRepoLedger();
  return {
    ...ledger,
    rows: ledger.rows.map((row) => ({
      ...row,
      verdict: "deferred",
      captureRef: null,
      deferredReason: row.deferredReason ?? "Fixture: not measured in this test.",
    })),
  };
}

function withRow(ledger: FindingsLedger, id: string, patch: Partial<FindingsLedgerRow>): FindingsLedger {
  return { ...ledger, rows: ledger.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) };
}

function rawCapture(probeId: ProbeId, extra?: Record<string, unknown>): Record<string, unknown> {
  return {
    schemaVersion: "1.0.0",
    probeId,
    readOnly: true,
    capturedAt: "2027-01-01T09:00:00.000Z",
    host: { userName: "JordanMiller", machineName: "CAD-WKSTN-904" },
    data: {
      window: {
        windowTitle: "MutinyBIM Showcase",
        controlType: "ControlType.Window",
        nativeWindowHandle: "0x001A0F24",
        boundingRectangle: { x: 120, y: 80, width: 1440, height: 900 },
      },
      census: { treeBuildMs: 88.4, totalNodes: 3 },
      ...extra,
    },
  };
}

/** Write a redacted capture and, unless told not to, its twin. Returns the path relative to the probes folder. */
function commitCapture(dir: string, rel: string, probeId: ProbeId, options?: { twin?: boolean }): string {
  const full = path.join(dir, rel);
  mkdirSync(path.dirname(full), { recursive: true });
  const redacted = redactWindowsProbeCapture(rawCapture(probeId));
  writeFileSync(full, JSON.stringify(redacted, null, 2) + "\n");
  if (options?.twin !== false) writeFileSync(normalizedTwinPath(full), serializeNormalizedTwin(redacted) + "\n");
  return rel;
}

function listSources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      // Tests and the probe folder itself hold example citations, not driver code.
      if (name !== "__tests__" && name !== "win-probes" && name !== "node_modules") out.push(...listSources(full));
    } else if (/\.(?:[cm]?[jt]sx?|ps1)$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

describe("ledger citations in code", () => {
  it("finds single and listed row ids with their lines, including ids of probes that do not exist", () => {
    const text = [
      "// UIA names are sparse on canvas hosts. ledger: W2-2",
      "const x = 1;",
      "/* background reads work, see ledger: W4-1, W3-1 */",
      "# ledger: W9-1",
      "// a ledger row, not a citation: W1-1",
    ].join("\n");
    expect(findLedgerCitations(text, "driver.ts")).toEqual([
      { file: "driver.ts", line: 1, rowId: "W2-2" },
      { file: "driver.ts", line: 3, rowId: "W4-1" },
      { file: "driver.ts", line: 3, rowId: "W3-1" },
      { file: "driver.ts", line: 4, rowId: "W9-1" },
    ]);
  });

  it("fails an unknown row, fails a deferred row unless allowed, and passes a measured row", () => {
    const ledger = withRow(deferredLedger(), "W2-1", {
      verdict: "confirms",
      captureRef: "captures/run-1/W2.json",
      observed: "Measured.",
    });
    const citations = findLedgerCitations("// ledger: W2-1\n// ledger: W3-1\n// ledger: W9-1", "driver.ts");

    const strict = checkLedgerCitations(ledger, citations);
    expect(strict.ok).toBe(false);
    expect(strict.errors).toEqual([
      expect.stringMatching(/^driver\.ts:2 cites ledger row "W3-1", which is still deferred/),
      expect.stringMatching(/^driver\.ts:3 cites ledger row "W9-1", which the ledger does not have/),
    ]);
    expect(strict.deferred.map((c) => c.rowId)).toEqual(["W3-1"]);

    const lenient = checkLedgerCitations(ledger, citations.slice(0, 2), { allowDeferred: true });
    expect(lenient).toEqual({ ok: true, errors: [], deferred: [citations[1]] });
  });
});

describe("ledger rows and the captures they cite", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "win-probe-ledger-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("passes a measured row whose capture is redacted and twinned, and leaves deferred rows alone", () => {
    const ref = commitCapture(dir, "captures/run-1/W2.json", "W2");
    const ledger = withRow(deferredLedger(), "W2-1", { verdict: "confirms", captureRef: ref });
    expect(checkLedgerCaptures(ledger, dir)).toEqual({ ok: true, errors: [] });
  });

  it("fails a missing capture, a path outside captures/, a raw capture, and another probe's capture", () => {
    commitCapture(dir, "captures/run-1/W3.json", "W3");
    const base = deferredLedger();
    const cases: Array<[string, RegExp]> = [
      ["captures/run-1/W2.json", /declared capture file is missing/],
      ["ledger.json", /must be a relative path under captures\//],
      ["../elsewhere/W2.json", /must be a relative path under captures\//],
      ["captures/run-1/W2.raw.json", /not a raw capture or a twin/],
      ["captures/run-1/W3.json", /does not match manifest "W2"/],
    ];
    for (const [captureRef, expected] of cases) {
      const result = checkLedgerCaptures(withRow(base, "W2-1", { verdict: "contradicts", captureRef }), dir);
      expect(result.ok).toBe(false);
      expect(result.errors.join("\n")).toMatch(expected);
    }
  });

  it("keeps the raw scratch folder and directory links out of evidence", () => {
    const ref = commitCapture(dir, "captures/raw/W2.json", "W2");
    const check = (captureRef: string) => checkLedgerCaptures(withRow(deferredLedger(), "W2-1", { verdict: "confirms", captureRef }), dir);
    expect(check(ref).ok).toBe(false);
    expect(checkCommittedCaptures(dir).ok).toBe(true);
    symlinkSync(path.join(dir, "captures/raw"), path.join(dir, "captures/alias"), "junction");
    expect(check("captures/alias/W2.json").ok).toBe(false);
    expect(checkCommittedCaptures(dir).ok).toBe(false);
  });

  it("fails a capture that was never redacted, even when it is well formed", () => {
    const full = path.join(dir, "captures/run-1/W1.json");
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, JSON.stringify(rawCapture("W1", { note: "C:\\Users\\JordanMiller\\probe.log" })));
    const ledger = withRow(deferredLedger(), "W1-1", { verdict: "new_edge", captureRef: "captures/run-1/W1.json" });
    const result = checkLedgerCaptures(ledger, dir);
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toMatch(/raw_profile_path|unredacted_identity_field|unredacted_content_text/);
  });

  it("fails a missing twin, and names where a stale twin differs", () => {
    const ref = commitCapture(dir, "captures/run-1/W2.json", "W2", { twin: false });
    const ledger = withRow(deferredLedger(), "W2-1", { verdict: "confirms", captureRef: ref });
    expect(checkLedgerCaptures(ledger, dir).errors).toEqual([
      expect.stringMatching(/normalized twin is missing beside the capture \(expected W2\.normalized\.json\)/),
    ]);

    const capture = JSON.parse(readFileSync(path.join(dir, ref), "utf8"));
    const stale = JSON.parse(serializeNormalizedTwin(capture));
    stale.data.census.totalNodes = 4;
    writeFileSync(normalizedTwinPath(path.join(dir, ref)), JSON.stringify(stale));
    const result = checkLedgerCaptures(ledger, dir);
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toMatch(/does not match its capture at \$\.data\.census\.totalNodes/);
  });
});

describe("every committed capture", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "win-probe-captures-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("matches a twin to an uppercase JSON capture but never to a directory", () => {
    commitCapture(dir, "captures/run/W2.JSON", "W2");
    expect(checkCommittedCaptures(dir)).toEqual({ ok: true, errors: [] });
    mkdirSync(path.join(dir, "captures/run/W3.json"));
    writeFileSync(path.join(dir, "captures/run/W3.normalized.json"), "{}");
    expect(checkCommittedCaptures(dir).errors.join(" ")).toContain("normalized twin has no capture");
  });

  it("is checked whether or not a row cites it", () => {
    commitCapture(dir, "captures/run-1/W4.json", "W4");
    expect(checkCommittedCaptures(dir)).toEqual({ ok: true, errors: [] });

    writeFileSync(path.join(dir, "captures/run-1/W5.json"), JSON.stringify(rawCapture("W5")));
    writeFileSync(path.join(dir, "captures/run-1/W1.raw.json"), JSON.stringify(rawCapture("W1")));
    writeFileSync(path.join(dir, "captures/run-1/W3.normalized.json"), "{}");
    writeFileSync(path.join(dir, "captures/run-1/notes.json"), JSON.stringify({ hello: "there" }));
    const errors = checkCommittedCaptures(dir).errors.join("\n");
    expect(errors).toMatch(/W1\.raw\.json: unredacted raw captures must never be committed/);
    expect(errors).toMatch(/W3\.normalized\.json: normalized twin has no capture beside it/);
    expect(errors).toMatch(/notes\.json: not a probe capture/);
    expect(errors).toMatch(/W5\.json: .*(?:unredacted_identity_field|unredacted_content_text)/);
    expect(errors).not.toMatch(/W4\.json/);
  });

  it("skips the git-ignored captures/raw/ scratch folder", () => {
    mkdirSync(path.join(dir, "captures/raw"), { recursive: true });
    writeFileSync(path.join(dir, "captures/raw/W1.json"), JSON.stringify(rawCapture("W1")));
    expect(checkCommittedCaptures(dir)).toEqual({ ok: true, errors: [] });
  });
});

describe("normalized twin diff", () => {
  it("is empty for the same twin in any key order and names each differing path otherwise", () => {
    expect(diffNormalizedTwins({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toEqual([]);
    expect(diffNormalizedTwins({ a: 1, b: [1, { c: 2 }], d: true }, { a: 2, b: [1, { c: 3 }] })).toEqual([
      { path: "$.a", expected: 1, actual: 2 },
      { path: "$.b[1].c", expected: 2, actual: 3 },
      { path: "$.d", expected: true, actual: undefined },
    ]);
    expect(diffNormalizedTwins({ p: ["x"] }, { p: ["x", "y"] })).toEqual([
      { path: "$.p", expected: ["x"], actual: ["x", "y"] },
    ]);
  });
});

describe("the ledger, captures and code in this repository", () => {
  it("cite only rows the ledger has, and only measured ones", () => {
    const ledger = loadRepoLedger();
    const citations = listSources(TOOLS_UI_DIR).flatMap((file) =>
      findLedgerCitations(readFileSync(file, "utf8"), path.relative(TOOLS_UI_DIR, file)),
    );
    expect(checkLedgerCitations(ledger, citations).errors).toEqual([]);
  });

  it("back every measured row with a committed, redacted, twinned capture", () => {
    expect(checkLedgerCaptures(loadRepoLedger(), WIN_PROBES_DIR).errors).toEqual([]);
    expect(checkCommittedCaptures(WIN_PROBES_DIR).errors).toEqual([]);
  });
});
