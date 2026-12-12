import { isPartModel3, resolveDim, resolvePartModel } from "@permitzip/bim-kernel";
import type { ScriptContext } from "./context";
import { onCompleteWorking } from "./working";

interface PoseCheck {
  partId: string;
  pose: string;
  driver: string;
  follower: string;
  /** The named feature must ride on the driver's child. */
  featureId: string;
}

type Finding =
  | { kind: "wrong-owner"; featureId: string; expectedBodyId: string; actualBodyId: string }
  | { kind: "slide-mismatch"; jointId: string; driverId: string; expectedMm: number; actualMm: number }
  | { kind: "interference"; bodyIds: string[]; featureIds: string[]; overlapMm3: number };

/**
 * Internal builder check for a pair of 1:1 slides on parallel rails in one part.
 * Tests positive-volume intersection per feature pair, in part coordinates.
 * Never adds overlaps across a union or extrapolates from a pose to a path.
 */
export function samplePose(ctx: ScriptContext, { partId, pose, driver, follower, featureId }: PoseCheck) {
  return onCompleteWorking(ctx, "samplePose", model => {
    const sample = { partId, pose, scope: "sampled", path: "not-proven" } as const;
    const unknown = { ...sample, state: "not-proven" } as const;
    const part = model.elements[partId];
    if (part?.kind !== "part") return unknown;
    const type = model.elements[part.typeId];
    if (type?.kind !== "part_type") return unknown;
    const def = type.definition, source = def.model;
    const values = def.positions?.find(p => p.id === pose)?.values;
    if (!values || !Object.keys(values).length || !source || !isPartModel3(source) || def.geometry.length ||
        source.closures.length || source.joints.length !== 2 || source.bodies.length !== 2 ||
        source.joints.some(j => j.kind !== "prismatic" || j.parent !== "ground" || j.axis.along !== "x")) return unknown;
    const units: Record<string, string> = {};
    for (const p of def.instanceParams) {
      if (p.kind !== "length" || !Number.isFinite(values[p.name])) return unknown;
      units[p.name] = "mm";
    }
    if (Object.keys(values).length !== def.instanceParams.length) return unknown;

    const solved = resolvePartModel(source, d => resolveDim(def, { ...part.values, ...values }, d), { detail: "fine" });
    const drive = solved.joints?.find(j => j.id === driver);
    const slide = solved.joints?.find(j => j.id === follower);
    if (solved.issues.length || solved.unloaded?.length || solved.bodies?.length !== 3 ||
        !drive || !slide || drive.child === slide.child || drive.value === null || slide.value === null ||
        !Number.isFinite(drive.value) || !Number.isFinite(slide.value)) return unknown;

    // Chords of a curved sketch are not faces. Require four authored lines
    // and prove their resolved loop alternates horizontal and vertical edges.
    const boxes = [];
    const owners = new Map<string, string>();
    for (const body of solved.bodies) {
      if (!body.program.steps.length) return unknown;
      for (const { id, operation, transform, op } of body.program.steps) {
        const f = source.features.find(feature => feature.id === id);
        if (owners.has(id) || f?.kind !== "extrude" || f.visibility || operation !== "join" || transform ||
            op.kind !== "extrude" || op.loops.length !== 1 || op.loops[0]?.length !== 4 ||
            op.frame.uAxis[0] !== 1 || op.frame.vAxis[1] !== 1 || op.frame.normal[2] !== 1) return unknown;
        const profile = source.profiles.find(p => p.id === f.profile);
        const sketch = source.sketches.find(s => s.id === profile?.sketch);
        if (!profile || profile.holes?.length || profile.outer.edges.length !== 4 ||
            !profile.outer.edges.every(e => sketch?.entities.find(x => x.id === e)?.kind === "line")) return unknown;
        const loop = op.loops[0];
        for (const [i, [x, y]] of loop.entries()) {
          const [u, v] = loop[(i + 1) % 4]!, [a, b] = loop[(i + 2) % 4]!;
          if ((x === u) === (y === v) || x === a || y === b) return unknown;
        }
        const xs = loop.map(p => p[0]), ys = loop.map(p => p[1]);
        const offsets = op.frame.origin.map((x, i) => x + body.transform[12 + i]!);
        const lo = [Math.min(...xs), Math.min(...ys), op.start].map((x, i) => x + offsets[i]!);
        const hi = [Math.max(...xs), Math.max(...ys), op.end].map((x, i) => x + offsets[i]!);
        if (!lo.every((x, i) => Number.isFinite(hi[i]! - x) && hi[i]! > x)) return unknown;
        boxes.push({ id, bodyId: body.id, lo, hi });
        owners.set(id, body.id);
      }
    }
    const owner = owners.get(featureId);
    if (!owner || owners.size !== source.features.length) return unknown;

    const findings: Finding[] = [];
    if (slide.value !== drive.value) findings.push({
      kind: "slide-mismatch", jointId: slide.id, driverId: drive.id, expectedMm: drive.value, actualMm: slide.value,
    });
    if (owner !== drive.child) findings.push({
      kind: "wrong-owner", featureId, expectedBodyId: drive.child, actualBodyId: owner,
    });
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        if (a.bodyId === b.bodyId) continue;
        const overlapMm3 = a.lo.reduce((volume, x, k) =>
          volume * Math.max(0, Math.min(a.hi[k]!, b.hi[k]!) - Math.max(x, b.lo[k]!)), 1);
        if (!Number.isFinite(overlapMm3)) return unknown;
        if (overlapMm3 > 0) findings.push({
          kind: "interference", bodyIds: [a.bodyId, b.bodyId], featureIds: [a.id, b.id], overlapMm3,
        });
      }
    }
    const joints = [drive, slide].map(j => ({ jointId: j.id, bodyId: j.child, translationMm: j.value }));
    return { ...sample, state: findings.length ? "findings" : "no-findings-at-sample", values, units, joints, findings };
  });
}
