/**
 * @jest-environment node
 *
 * Review fix on #437: the per-edit hardware availability check and the saved-table pick read the kernel's kind index,
 * not every element (CONTRIBUTING: budget at 250,000 and 1,000,000 elements; no full-model scans on hot paths).
 * Each size takes a model of that many walls plus a few catalog records, makes one edit through the kernel, and asks
 * again on the new revision. Timings are logged on every run and asserted only with OPENINGS_PERF=1.
 */
import { asElementId, catalogRecords, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { hasRecordOf, indexedRecords } from "../src/catalog-index";
import { HARDWARE_SET_TYPE } from "../src/ids";
import { apply, emptyModel, openingsSet } from "./helpers/model";

const RUN_BUDGETS = process.env.OPENINGS_PERF === "1";

function modelOf(size: number): ModelState {
  const base = emptyModel(`scale-${size}`);
  const elements: Record<string, BimElement> = { ...base.elements };
  for (let i = 0; i < size; i++) {
    const id = asElementId(`w-${i}`);
    elements[id] = { id, kind: "wall", version: 1, authoredRev: {}, partition: { level: "Level 1", zone: "Z1", discipline: "architecture" }, start: { x: i, y: 0 }, end: { x: i, y: 3000 }, thickness: 150, height: 3000, wallType: "W" } as unknown as BimElement;
  }
  return { ...base, elements };
}

function timed(f: () => unknown, runs = 20): number {
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    f();
    t.push(performance.now() - s);
  }
  return t.sort((a, b) => a - b)[Math.floor(runs / 2)]!;
}

describe.each([250_000, 1_000_000])("hot-path catalog reads at %d elements", (size) => {
  jest.setTimeout(240_000);

  it("answer like catalogRecords, on a fresh revision, without a pass over the model", () => {
    const set = openingsSet();
    const m0 = modelOf(size);
    hasRecordOf(m0.elements, HARDWARE_SET_TYPE); // builds the index once
    // Each edit is a new revision whose elements record the lint pass hasn't seen: ask once on each, as lint does.
    const revisions: ModelState[] = [];
    let m = m0;
    for (let i = 0; i < 20; i++) revisions.push((m = apply(set, m, [{ type: "create_level", levelId: `S${i}`, name: `Scale ${i}`, elevationMm: (i + 2) * 3000 }])));
    const m1 = revisions.at(-1)!;
    expect(hasRecordOf(m1.elements, HARDWARE_SET_TYPE)).toBe(catalogRecords(m1, HARDWARE_SET_TYPE).length > 0);
    expect(indexedRecords(m1.elements, HARDWARE_SET_TYPE).map((r) => r.id)).toEqual(catalogRecords(m1, HARDWARE_SET_TYPE).map((r) => r.id));
    let k = 0;
    const indexed = timed(() => hasRecordOf(revisions[k++ % revisions.length]!.elements, HARDWARE_SET_TYPE));
    console.log(`hot path at ${size}: indexed availability median ${indexed.toFixed(3)} ms (logged; OPENINGS_PERF=1 asserts it)`);
    if (RUN_BUDGETS) expect(indexed).toBeLessThan(2);
  });
});
