import { elementsOfKind, levelElevationOf, nominalInOf, runLabel, type ElementId, type ModelState, type PartInstance, type RunSegment } from "@permitzip/bim-kernel";
import type { ResolvedPlumbingCodeRules } from "../routing/pipe/plumbing-settings";
import { individualDrainVents } from "./vent-layout";
import {
  codeRulesFor,
  fixtureHasOwnVent,
  isDrainSegment,
  isPlumbingFixturePart,
  isVentSegment,
  isVentTakeoffBelowCenterline,
  isVertical,
  partVentMethod,
  runNeighbours,
  segmentLabelOf,
  systemOf,
  throughInlineDrainPart,
  ventEndsAtBranch,
  ventEndsOf,
  type VentingFinding,
} from "./venting";

/** One horizontal branch that the circuit vent check reads, tagged as circuit vented or found to be a battery. */
interface CircuitBranch {
  readonly anchor: RunSegment;
  readonly branchSegs: readonly RunSegment[];
  /** The fixtures that count towards the limit. */
  readonly fixtures: readonly PartInstance[];
  readonly ventSegs: ReadonlyMap<string, RunSegment>;
  /** The vents whose size is checked. */
  readonly sizedVents: readonly RunSegment[];
  readonly connectedStacks: ReadonlyMap<ElementId, RunSegment>;
}

const circuitBranchesCache = new WeakMap<object, readonly CircuitBranch[]>();

/** Every branch the circuit vent check reads. Worked out once per model. */
function circuitBranches(els: ModelState["elements"]): readonly CircuitBranch[] {
  const hit = circuitBranchesCache.get(els);
  if (hit) return hit;
  const out: CircuitBranch[] = [];

  // Group horizontal sanitary segments into connected horizontal branches (stop at vertical stacks).
  const horizDrains = elementsOfKind(els, "run_segment").filter((s) => isDrainSegment(els, s) && !isVertical(s));
  const seen = new Set<string>();

  for (const seed of horizDrains) {
    if (seen.has(seed.id)) continue;
    const branchSegs: RunSegment[] = [];
    const fixtureParts = new Map<string, PartInstance>();
    const ventSegs = new Map<string, RunSegment>();
    const connectedStacks = new Map<ElementId, RunSegment>();
    const queue: string[] = [seed.id];
    const localSeen = new Set<string>([seed.id]);

    while (queue.length > 0) {
      const node = queue.shift() as string;
      const hash = node.indexOf("#");
      if (hash >= 0) {
        const part = els[node.slice(0, hash)];
        if (part?.kind === "part" && isPlumbingFixturePart(els, part)) {
          fixtureParts.set(part.id, part);
        }
        for (const nb of throughInlineDrainPart(els, node)) {
          if (localSeen.has(nb)) continue;
          localSeen.add(nb);
          queue.push(nb);
        }
        continue;
      }
      const el = els[node];
      if (!el) continue;
      if (el.kind === "run_segment") {
        const seg: RunSegment = el;
        if (Boolean(isDrainSegment(els, seg))) {
          if (isVertical(seg)) {
            // A short vertical fixture drop (<= 6 ft) terminating at a fixture is part of this
            // horizontal battery branch, not a multi-story soil/waste stack.
            const riseMm = Math.abs(seg.end.z - seg.start.z);
            const linksFixture =
              (seg.links.start && els[seg.links.start.elementId]?.kind === "part" && isPlumbingFixturePart(els, els[seg.links.start.elementId] as PartInstance)) ||
              (seg.links.end && els[seg.links.end.elementId]?.kind === "part" && isPlumbingFixturePart(els, els[seg.links.end.elementId] as PartInstance));
            if (!linksFixture && riseMm >= 1800) {
              connectedStacks.set(seg.id, seg);
              continue;
            }
            // Traverse short vertical fixture drops to collect their attached fixtures without merging separate stories
            if (riseMm >= 1800) {
              connectedStacks.set(seg.id, seg);
              continue;
            }
          } else {
            seen.add(seg.id);
            branchSegs.push(seg);
          }
        } else if (Boolean(isVentSegment(els, seg))) {
          ventSegs.set(seg.id, seg);
          continue;
        } else {
          continue;
        }
      } else if (el.kind !== "run_fitting") {
        continue;
      }
      for (const nb of runNeighbours(els, node)) {
        if (localSeen.has(nb)) continue;
        localSeen.add(nb);
        queue.push(nb);
      }
    }

    const [anchor] = branchSegs;
    if (!anchor) continue;
    const fixtures = [...fixtureParts.values()];
    // Also discover any vent segments tapping a fixture's vent connector or starting directly on this horizontal branch.
    const ventEnds = ventEndsOf(els);
    const found = new Set<number>();
    for (const f of fixtures) for (const at of ventEnds.byPart.get(f.id) ?? []) found.add(at);
    for (const at of ventEndsAtBranch(els, branchSegs)) found.add(at);
    // In model order, as a scan of every pipe would add them.
    for (const at of [...found].sort((a, b) => a - b)) {
      const seg = ventEnds.segs[at] as RunSegment;
      if (!ventSegs.has(seg.id)) ventSegs.set(seg.id, seg);
    }
    const sys = systemOf(els, anchor.systemId);
    const taggedCircuit =
      (sys ? /\bcircuit[- ]?vent/i.test(sys.name) : false) ||
      fixtures.some((p) => partVentMethod(els, p) === "circuit") ||
      [...ventSegs.values()].some((v) => {
        const vs = systemOf(els, v.systemId);
        return (vs ? /\bcircuit[- ]?vent/i.test(vs.name) : false) || /\bcircuit[- ]?vent/i.test(segmentLabelOf(v));
      });

    // Topological battery detection: >= 3 unvented fixtures on a horizontal branch with at least 1 vent tapping the branch directly.
    let unventedFixtures = fixtures.filter((p) => !fixtureHasOwnVent(els, p));
    let sizedVents: readonly RunSegment[] = [...ventSegs.values()];
    if (!taggedCircuit) {
      if (unventedFixtures.length < 3 || ventSegs.size < 1) continue;
      const drainVents = individualDrainVents(els);
      unventedFixtures = unventedFixtures.filter((p) => !drainVents.has(p.id));
      if (unventedFixtures.length < 3) continue;
      const battery = new Set(unventedFixtures.map((p) => p.id));
      const individual = new Set(fixtures.filter((p) => !battery.has(p.id)).flatMap((p) => [
        ...(ventEnds.byPart.get(p.id) ?? []).map((at) => (ventEnds.segs[at] as RunSegment).id),
        ...(drainVents.get(p.id) ?? []),
      ]));
      const shared = sizedVents.filter((v) => !individual.has(v.id));
      // With no shared vent, a battery has only its neighbours' vents to rely on, so those are the ones to size.
      if (shared.length > 0) sizedVents = shared;
    }

    out.push({ anchor, branchSegs, fixtures: taggedCircuit ? fixtures : unventedFixtures, ventSegs, sizedVents, connectedStacks });
  }
  circuitBranchesCache.set(els, out);
  return out;
}

/** By fixture: the vents the circuit vent check sizes on its branch. A fixture that isn't here is on no branch that check reads. */
export function circuitCheckedVents(els: ModelState["elements"]): ReadonlyMap<string, ReadonlySet<string>> {
  const out = new Map<string, ReadonlySet<string>>();
  for (const { fixtures, sizedVents } of circuitBranches(els)) {
    const vents = new Set<string>(sizedVents.map((v) => v.id));
    for (const { id } of fixtures) {
      const other = out.get(id);
      out.set(id, other ? new Set([...other, ...vents]) : vents);
    }
  }
  return out;
}

/**
 * Checks circuit-vented horizontal branches (IPC 914):
 *  - Detects branches tagged with `vent_method: "circuit"` / `circuit_vent: true` / system name
 *    matching `circuit vent`, OR horizontal sanitary branches serving a battery of >= 3 fixtures
 *    where fixtures share branch-level vent(s) instead of individual fixture vents. Without a tag, a
 *    fixture with a vent of its own (on its vent connector, or on its drain before that meets another
 *    fixture's) is no part of the battery, and its vent is not sized as the battery's.
 *  - Verifies fixture count <= `venting.circuitVentMaxFixtures` (default 8),
 *    circuit vent pipe size >= `venting.circuitVentMinSizeIn` (default 2") and >= half the branch drain,
 *    and relief vent presence when discharging into a multi-story stack (`venting.circuitVentRequireReliefVent`).
 */
export function checkCircuitVenting(model: Pick<ModelState, "elements">, rulesOverride?: ResolvedPlumbingCodeRules): readonly VentingFinding[] {
  const els = model.elements;
  const rules = codeRulesFor(els, rulesOverride);
  const vr = rules.venting;
  const code = rules.codeBasis;
  const findings: VentingFinding[] = [];

  for (const { anchor, branchSegs, fixtures, ventSegs, sizedVents, connectedStacks } of circuitBranches(els)) {
    const branchMaxIn = Math.max(...branchSegs.map((s) => nominalInOf(s.size)));
    const fixtureCount = fixtures.length;

    // 1. Max fixtures on a circuit-vented branch (IPC 914.1: default 8)
    if (fixtureCount > vr.circuitVentMaxFixtures) {
      findings.push({
        kind: "circuit_vent",
        code: "circuit_vent_too_many_fixtures",
        severity: "error",
        elementIds: [anchor.id, ...fixtures.map((f) => f.id)],
        anchorId: anchor.id,
        message: `Circuit-vented branch ${runLabel(els, anchor)} serves ${fixtureCount} fixtures, exceeding the ${vr.circuitVentMaxFixtures}-fixture limit (${code} / IPC 914.1)`,
        cite: `${code} / IPC 914.1`,
        fixHint: `split the battery into separate circuit-vented branches of at most ${vr.circuitVentMaxFixtures} fixtures each, or add individual/branch vents`,
      });
    }

    // 2. Minimum circuit vent diameter (IPC 914.3: >= 2" and >= half the horizontal branch drain)
    const minVentIn = Math.max(vr.circuitVentMinSizeIn, branchMaxIn / 2);
    for (const vs of sizedVents) {
      const ventIn = nominalInOf(vs.size);
      if (ventIn + 1e-6 < minVentIn) {
        findings.push({
          kind: "circuit_vent",
          code: "circuit_vent_undersized",
          severity: "error",
          elementIds: [vs.id, anchor.id],
          anchorId: vs.id,
          message: `Circuit vent ${runLabel(els, vs)} is ${Math.round(ventIn * 100) / 100}", smaller than the ${Math.round(minVentIn * 100) / 100}" minimum (>= ${vr.circuitVentMinSizeIn}" and half the ${Math.round(branchMaxIn * 100) / 100}" branch; ${code} / IPC 914.3)`,
          cite: `${code} / IPC 914.3`,
          fixHint: `resize the circuit vent to at least ${Math.round(minVentIn * 100) / 100}"`,
        });
      }
    }

    // 3. Relief vent required when a circuit-vented branch connects to a stack receiving drainage from an upper story (IPC 914.4)
    if (vr.circuitVentRequireReliefVent && connectedStacks.size > 0) {
      const branchElev = levelElevationOf(els, anchor.levelId) + (anchor.start.z + anchor.end.z) / 2;
      const hasUpperDrainage = [...connectedStacks.values()].some((st) => {
        const topZ = Math.max(levelElevationOf(els, st.levelId) + st.start.z, levelElevationOf(els, st.levelId) + st.end.z);
        return topZ > branchElev + 1800; // stack extends >= 6 ft above this branch (upper floor drainage)
      });
      // A circuit-vented branch on a multi-story stack needs at least 2 vent connections (circuit vent + relief vent)
      // Keep sizing diagnostics on physical vents, but do not credit low takeoffs as protection.
      const connections = [...ventSegs.values()].filter((seg) =>
        ![seg.links.start, seg.links.end].some((link) => link && isVentTakeoffBelowCenterline(els, els[link.elementId])),
      ).length;
      if (hasUpperDrainage && connections < 2) {
        findings.push({
          kind: "circuit_vent",
          code: "circuit_vent_relief_missing",
          severity: "warning",
          elementIds: [anchor.id, ...connectedStacks.keys()],
          anchorId: anchor.id,
          message: `Circuit-vented branch ${runLabel(els, anchor)} joins a stack receiving upper-story drainage with no relief vent (${connections} vent connection found; ${code} / IPC 914.4)`,
          cite: `${code} / IPC 914.4`,
          fixHint: "add a relief vent between the most downstream fixture on the circuit-vented branch and the soil/waste stack",
        });
      }
    }
  }

  return findings;
}
