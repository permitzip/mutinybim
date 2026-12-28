// SPDX-License-Identifier: Apache-2.0
import { distance, pointSegmentDistanceMm, type BimElement, type ModelState, type RunFitting } from "@permitzip/bim-kernel";
import { feet, type RuleDef } from "@permitzip/bim-lint";

const RULE = "water-straight-drop";
const EPS_MM = 0.01;

// Follow a single pipe away from a fitting, in either drawing direction.
// An intermediate branch or accessory makes this more than a simple drop.
function leg(model: ModelState, fitting: RunFitting, from?: string) {
  const ref = fitting.ports.find(p => p.link && p.link.elementId !== from)?.link;
  if (!ref || (ref.port !== "start" && ref.port !== "end")) return;
  const pipe = model.elements[ref.elementId];
  if (pipe?.kind !== "run_segment" || pipe.systemId !== fitting.systemId || pipe.branches.length ||
      pipe.links[ref.port]?.elementId !== fitting.id) return;
  const far = ref.port === "start" ? "end" : "start";
  return { pipe, point: pipe[far], next: pipe.links[far] };
}

function offset(model: ModelState, tee: BimElement) {
  if (tee.kind !== "run_fitting" || tee.fittingType !== "tee" || tee.domain !== "pipe" || tee.host?.face !== "bottom" || tee.ports.length !== 1) return;
  const main = model.elements[tee.host.segmentId];
  if (main?.kind !== "run_segment" || main.systemId !== tee.systemId || Math.abs(main.start.z - main.end.z) > EPS_MM) return;
  const drop = leg(model, tee);
  if (!drop?.next || drop.point.z >= tee.position.z || distance(drop.point, tee.position) > EPS_MM) return;
  const bend = model.elements[drop.next.elementId];
  if (bend?.kind !== "run_fitting" || bend.fittingType !== "elbow" || bend.systemId !== tee.systemId) return;
  const tail = leg(model, bend, drop.pipe.id);
  if (!tail || tail.next || Math.abs(tail.point.z - drop.point.z) > EPS_MM) return;
  if (pointSegmentDistanceMm(tail.point, main.start, main.end) > EPS_MM ||
      distance(tail.point, main.start) <= EPS_MM || distance(tail.point, main.end) <= EPS_MM) return;
  return { main, drop: drop.pipe, bend, tail: tail.pipe };
}

export const waterStraightDrop: RuleDef = {
  id: RULE, version: 1, severity: "info", pack: "systems",
  title: "An open domestic water drop turns under its own main",
  scope: "system",
  run(ctx, system) {
    if (system.kind !== "mep_system" || (system.systemKind !== "domestic_cold_water" && system.systemKind !== "domestic_hot_water")) return;
    for (const id of ctx.systemMembers(system.id)) {
      const tee = ctx.model.elements[id];
      if (!tee) continue;
      const candidate = offset(ctx.model, tee);
      if (!candidate) continue;
      const { main, drop, bend, tail } = candidate;
      const { x, y, z } = bend.position;
      ctx.emit({
        rule: RULE, severity: "info", elementIds: [tee.id, bend.id, drop.id, tail.id, main.id],
        dependencyIds: [system.id],
        at: { level: ctx.levelNameOf(bend), x_ft: feet(x), y_ft: feet(y), z_ft: feet(z) },
        message: "The open end lies below this main. A straight drop could save one elbow. Check the inlet, tee spacing, supports and clearance before moving the tee.",
      });
    }
  },
};
