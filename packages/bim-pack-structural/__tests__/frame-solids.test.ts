// SPDX-License-Identifier: Apache-2.0
import type { ModelState } from "@permitzip/bim-kernel/types";
import { framePackage } from "../src/fabrication/frame-package";
import { frameSolids, type FabricationSolids } from "../src/fabrication/frame-solids";
import { facesVolume } from "../src/fabrication/solid-faces";
import { connectionsFrame, LINKS_JOB } from "./connections-kit";
import { mixedFrame, mixedJob } from "./mixed-profiles-kit";
import { BUILDING_JOB, GRIDS, steelFrame } from "./steel-frame-kit";

/** The solids are held against the manifest in the job's files, which is written from the drawings' own build of the steel. */
type P3 = readonly [number, number, number];
interface Manifest {
  readonly pieces: readonly { readonly id: string; readonly provisionalMark: string | null }[];
  readonly holes: readonly { readonly id: string; readonly piece: string; readonly at: P3; readonly axis: P3; readonly diameter?: number }[];
  readonly bolts: readonly { readonly id: string; readonly placed: string }[]; readonly welds: readonly { readonly id: string }[]; readonly anchorRods: readonly { readonly id: string }[];
}
const solidsOf = (m: ModelState, job: unknown): FabricationSolids => { const s = frameSolids(m, job); if ("problems" in s) throw new Error(s.problems.join("\n")); return s; };
const manifestOf = (m: ModelState, job: unknown): Manifest => { const p = framePackage(m, job, { timeStamp: "2026-12-31T00:00:00Z" }); if ("problems" in p) throw new Error(p.problems.join("\n")); const f = p.files.find((x) => x.name.endsWith("_job-manifest.json")); return JSON.parse(typeof f?.data === "string" ? f.data : "") as Manifest; };
const mid = (r: readonly P3[]): P3 => [0, 1, 2].map((k) => r.reduce((s, p) => s + (p[k] ?? 0), 0) / r.length) as unknown as P3;
const between = (a: P3, b: P3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const MOVED = { turnDeg: 27.3, at: [881_234.5, -312_345.25, 3_000] } as const;
const jobs: readonly (readonly [string, () => ModelState, unknown])[] = [
  ["a building on column bases", () => steelFrame({ more: GRIDS }), BUILDING_JOB],
  ["every kind of connection, turned and moved", () => connectionsFrame(MOVED), LINKS_JOB],
  ["channels, angles and tubes", () => mixedFrame(), mixedJob()],
];
describe.each(jobs)("%s", (_name, frame, job) => {
  const model = frame(), made = solidsOf(model, job), manifest = manifestOf(model, job), byId = new Map(made.solids.map((s) => [s.id, s]));
  it("shows every piece, bolt, rod and weld of the files once, with their marks", () => {
    expect(made.notes.filter((n) => n.includes("shown without"))).toEqual([]);
    expect(made.withheld).toEqual([]);
    expect([...byId.keys()].sort()).toEqual([...manifest.pieces, ...manifest.bolts, ...manifest.anchorRods, ...manifest.welds].map((p) => p.id).sort());
    expect(made.solids).toHaveLength(byId.size);
    for (const p of manifest.pieces) expect(byId.get(p.id)?.mark ?? null).toBe(p.provisionalMark);
  });
  it("has every hole of the files through its own piece", () => {
    for (const h of manifest.holes) {
      const rings = (byId.get(h.piece)?.faces ?? []).flatMap((f) => f.holes).filter((r) => r.length === 24).map(mid);
      // The two ends of the hole are on its own line, one either side.
      const on = rings.filter((r) => { const d = [r[0] - h.at[0], r[1] - h.at[1], r[2] - h.at[2]] as const, k = d[0] * h.axis[0] + d[1] * h.axis[1] + d[2] * h.axis[2]; return Math.abs(k) < 60 && between(r, [h.at[0] + h.axis[0] * k, h.at[1] + h.axis[1] * k, h.at[2] + h.axis[2] * k]) < 0.01; });
      if (on.length !== 2) throw new Error(`${h.id} meets ${on.length} faces of ${h.piece}`);
    }
    expect(made.solids.flatMap((s) => s.faces.flatMap((f) => f.holes.filter((r) => r.length === 24)))).toHaveLength(2 * manifest.holes.length);
  });
  it("is closed steel with its outside out", () => {
    for (const s of made.solids) {
      expect(facesVolume(s.faces)).toBeGreaterThan(0);
      for (const f of s.faces) for (const r of [f.outer, ...f.holes]) for (const p of r) if (!p.every(Number.isFinite)) throw new Error(s.id);
    }
  });
  it("names the member, the connection and the drawing of every part", () => {
    for (const s of made.solids) {
      expect(s.memberIds.length).toBeGreaterThan(0);
      for (const id of s.memberIds) expect(["beam", "column"]).toContain(model.elements[id]?.kind);
      expect(s.connection === null).toBe(s.kind === "member");
      if (s.kind === "member" || s.kind === "plate") expect(s.facts.find((g) => g.title === "Drawings")?.rows[0]).toEqual({ label: "Piece drawing", value: s.mark });
    }
  });
});

it("follows a change to the model, and says what a missing design leaves out", () => {
  const wide = (section: string) => solidsOf(steelFrame({ more: GRIDS, values: { f0: { "struct.section": section } } }), BUILDING_JOB).solids.find((s) => s.id === "f0");
  // The same length of W14X22, 13.7 by 5.00, takes the place of W12X26, 12.2 by 6.49.
  const [before, after] = [wide("W12X26"), wide("W14X22")], deep = (s: typeof before): number => { const z = (s?.faces ?? []).flatMap((f) => f.outer.map((p) => p[2])); return Math.max(...z) - Math.min(...z); };
  expect(deep(before)).toBeCloseTo(12.2 * 25.4, 1);
  expect(deep(after)).toBeCloseTo(13.7 * 25.4, 1);
  const first = "f0:start", partial = solidsOf(steelFrame({ more: GRIDS }), { ...BUILDING_JOB, joints: BUILDING_JOB.joints.filter((j) => j.beam !== "f0" || j.end !== "start") });
  expect(partial.complete).toBe(false);
  expect(partial.open.map((o) => o.id)).toContain(first);
  expect(partial.withheld.map((w) => w.id)).toContain(first.split(":")[0]);
  for (const w of partial.withheld) { expect(w.reasons.length).toBeGreaterThan(0); expect(partial.solids.some((s) => s.id === w.id)).toBe(false); }
});
