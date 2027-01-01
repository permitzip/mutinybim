/**
 * @jest-environment node
 *
 * #2282 Design Risk Report performance gate (`risk.report.bucket`):
 * verifies that `evaluateRiskReport` (room and level bucketing, point + element
 * location, and version-diff change attribution) uses O(1) indexed spatial reads
 * at 250,000 and 1,000,000 elements.
 *
 * Budgets (calibrated machine):
 * - 250k elements (1,960 rooms, 7,000 findings, 2,000 changed elements):
 *   room p50 <= 80 ms / p95 <= 160 ms; level p50 <= 40 ms / p95 <= 80 ms.
 * - 1M elements (7,840 rooms, 20,000 findings, 5,000 changed elements):
 *   room p50 <= 200 ms / p95 <= 400 ms; level p50 <= 100 ms / p95 <= 200 ms.
 *
 * R2282_PERF=1 runs it; R2282_PERF_SCALE=XS|250k|1M picks the building (default XS).
 */
import { asElementId, elementsOfKind, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { createFullBimModel, FULL_BIM_TIERS } from "@permitzip/bim-first-party/seed";
import { evaluateRiskReport, type Finding } from "../src";

const RUN = process.env.R2282_PERF === "1";
const ABSOLUTE_BUDGETS = process.env.MUTINYBIM_PERF_BUDGETS !== "relative";
const SCALE = process.env.R2282_PERF_SCALE ?? "XS";
const describePerf = RUN ? describe : describe.skip;

const BUDGETS =
  SCALE === "1M"
    ? { room: { p50: 200, p95: 400 }, level: { p50: 100, p95: 200 } }
    : { room: { p50: 80, p95: 160 }, level: { p50: 40, p95: 80 } };

function pct(list: readonly number[], p: number): number {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0;
}

function buildScenario(scale: string): { model: ModelState; findings: Finding[]; changedIds: string[] } {
  const tier = scale === "1M" ? FULL_BIM_TIERS["1M"] : scale === "250k" ? FULL_BIM_TIERS["250k"] : FULL_BIM_TIERS.XS;
  const base = createFullBimModel(tier);
  const rooms = elementsOfKind(base.elements, "room");
  const levelNames = [...new Set(rooms.map((r) => r.partition?.level ?? "Level 1"))].sort();
  const elements: Record<string, BimElement> = { ...base.elements };
  levelNames.forEach((name, idx) => {
    const id = asElementId(`lvl-${idx + 1}`);
    elements[id] = { id, kind: "level", version: 1, authoredRev: {}, name, elevationMm: idx * 4000 };
  });
  const model: ModelState = { ...base, elements };

  const nFindings = scale === "1M" ? 20_000 : scale === "250k" ? 7_000 : 500;
  const nChanges = scale === "1M" ? 5_000 : scale === "250k" ? 2_000 : 200;
  const sampleEls: BimElement[] = [];
  for (const el of Object.values(model.elements)) {
    if (el.kind === "wall" || el.kind === "opening" || el.kind === "column") {
      sampleEls.push(el);
      if (sampleEls.length >= Math.max(nFindings, nChanges)) break;
    }
  }
  const findings: Finding[] = [];
  const pointCount = Math.floor(nFindings * 0.7);
  for (let i = 0; i < nFindings; i++) {
    const el = sampleEls[i % sampleEls.length];
    if (!el) continue;
    if (i < pointCount) {
      const r = rooms[i % rooms.length];
      const p0 = r?.outline[0];
      const p2 = r?.outline[2] ?? r?.outline[1];
      if (!r || !p0 || !p2) continue;
      findings.push({
        id: `f-pt-${i}`,
        rule: "hard-clash",
        severity: "error",
        message: "clash",
        elementIds: [el.id],
        at: { level: r.partition?.level ?? "Level 1", x_ft: ((p0.x + p2.x) / 2) / 304.8, y_ft: ((p0.y + p2.y) / 2) / 304.8, z_ft: 0, hasPoint: true },
      });
    } else {
      findings.push({
        id: `f-el-${i}`,
        rule: "no-host",
        severity: "warning",
        message: "unhosted",
        elementIds: [el.id],
        at: { level: "", x_ft: 0, y_ft: 0, z_ft: 0, hasPoint: false },
      });
    }
  }
  const changedIds = sampleEls.slice(0, nChanges).map((e) => e.id);
  return { model, findings, changedIds };
}

describePerf("r2282-risk-report-perf (risk.report.bucket)", () => {
  it(`buckets findings and changes within budget at ${SCALE}`, () => {
    const { model, findings, changedIds } = buildScenario(SCALE);
    const elementTotal = Object.keys(model.elements).length;
    for (const bucket of ["room", "level"] as const) {
      const times: number[] = [];
      let lastReport: ReturnType<typeof evaluateRiskReport> | undefined;
      for (let run = 0; run < 8; run++) {
        const t0 = performance.now();
        lastReport = evaluateRiskReport(model, [{ source: "clashes", findings }], null, {
          bucket,
          changes: { label: "r1->r2", elementIds: changedIds },
        });
        times.push(performance.now() - t0);
      }
      const warm = times.slice(2);
      const p50 = pct(warm, 0.5);
      const p95 = pct(warm, 0.95);
      process.stderr.write(
        `[r2282-risk-report-perf] ${SCALE} bucket=${bucket} elements=${elementTotal} findings=${findings.length} changes=${changedIds.length} p50=${p50.toFixed(1)}ms p95=${p95.toFixed(1)}ms\n`,
      );
      expect(lastReport).toBeDefined();
      expect(lastReport?.totals.clashes).toBe(findings.length);
      expect((lastReport?.locatedBy.point ?? 0) + (lastReport?.locatedBy.element ?? 0)).toBe(findings.length);
      expect(lastReport?.changes?.located).toBe(changedIds.length);
      if (ABSOLUTE_BUDGETS) {
        expect(p50).toBeLessThanOrEqual(BUDGETS[bucket].p50);
        expect(p95).toBeLessThanOrEqual(BUDGETS[bucket].p95);
      }
    }
  }, 600_000);
});
