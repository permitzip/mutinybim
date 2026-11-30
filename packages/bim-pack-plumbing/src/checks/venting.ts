import {
  elementsOfKind,
  isVerticalLeg,
  levelElevationOf,
  loadPointTotals,
  nominalInOf,
  paramValue,
  resolveConnectors,
  runLabel,
  runNeighbours,
  serviceOf,
  sub3,
  type BimElement,
  type ElementId,
  type MepSystem,
  type ModelState,
  type PartInstance,
  type PartTypeDefinition,
  type RunSegment,
} from "@permitzip/bim-kernel";
import { isCleanoutFitting, isCleanoutPart } from "../drainage/cleanouts";
import { projectPlumbingSettings } from "../routing/pipe/plumbing-catalog";
import { resolvePlumbingCodeRulesFromEntry, type ResolvedPlumbingCodeRules } from "../routing/pipe/plumbing-settings";

/**
 * Full IPC / configurable venting checks alongside wet venting (`wet-vent.ts`, IPC 912):
 *
 *  - **Circuit venting (IPC 914)**: battery of fixtures on a uniformly sized horizontal
 *    branch vented by a single circuit vent between the two most upstream fixtures;
 *    checks fixture count limit (default 8), minimum circuit vent size (default 2" and
 *    >= half the branch drain), and relief vent requirement when discharging to a stack
 *    receiving drainage from an upper story.
 *  - **Island fixture venting (IPC 916)**: under-counter loop / foot vent for island
 *    sinks & lavatories; prohibits water closets/urinals, requires return/foot vent
 *    rising above flood-level rim (or connected to a vent stack), and requires cleanout
 *    access on the island loop.
 *  - **Stack venting (IPC 910 / Waste Stack Vent IPC 913)**: unvented fixtures discharging
 *    directly into a soil/waste stack continuing full-size upward as a stack vent; checks
 *    max stories/branch intervals (default 1 for IPC 910.1), stack vent diameter >= stack
 *    diameter, and DFU cap (IPC Table 913.4 or project override).
 *
 * Every threshold is read from `resolvePlumbingCodeRulesFromEntry(projectPlumbingSettings(elements))`
 * so UPC, state-amended, and firm-specific rules work without hardcoding IPC-only numbers.
 */

type Elements = Readonly<Record<string, BimElement>>;

export type VentingCheckKind = "circuit_vent" | "island_vent" | "stack_vent" | "trap_vent";

export type VentingFindingCode =
  | "circuit_vent_too_many_fixtures"
  | "circuit_vent_undersized"
  | "circuit_vent_relief_missing"
  | "island_vent_prohibited_fixture"
  | "island_vent_return_missing"
  | "island_vent_cleanout_missing"
  | "stack_vent_too_many_stories"
  | "stack_vent_undersized"
  | "stack_vent_over_dfu"
  | "unvented_fixture_trap";

export interface VentingFinding {
  readonly kind: VentingCheckKind;
  readonly code: VentingFindingCode;
  readonly severity: "error" | "warning";
  readonly elementIds: readonly ElementId[];
  readonly anchorId: ElementId;
  readonly message: string;
  readonly cite: string;
  readonly fixHint: string;
}

/** IPC Table 913.4 default max DFU for a waste stack vent (by stack diameter, in.). */
const IPC_913_4_MAX_DFU: ReadonlyArray<{ readonly sizeIn: number; readonly maxDfu: number }> = [
  { sizeIn: 1.5, maxDfu: 2 },
  { sizeIn: 2, maxDfu: 4 },
  { sizeIn: 3, maxDfu: 24 },
  { sizeIn: 4, maxDfu: 50 },
  { sizeIn: 5, maxDfu: 75 },
  { sizeIn: 6, maxDfu: 100 },
];

const WATER_CLOSET_OR_URINAL_RE = /\b(water[- ]?closet|toilet|urinal|wc[- ]?f[tv]|wc)\b/i;

function partDefOf(els: Elements, part: PartInstance): PartTypeDefinition | null {
  const t = els[part.typeId];
  return t?.kind === "part_type" ? t.definition : null;
}

function readPartParam(def: PartTypeDefinition, part: PartInstance, name: string): unknown {
  const v = paramValue(def, part.values, name);
  if (v !== undefined) return v;
  if (name in part.values) return part.values[name];
  if (name in def.typeValues) return def.typeValues[name];
  return undefined;
}

function readPartText(def: PartTypeDefinition, part: PartInstance): string {
  return [
    def.familyName,
    def.typeName,
    part.mark,
    String(readPartParam(def, part, "description") ?? ""),
    String(readPartParam(def, part, "note") ?? ""),
    String(readPartParam(def, part, "vent_method") ?? ""),
    part.planned?.note ?? "",
  ].join(" ");
}

function isVertical(seg: RunSegment): boolean {
  return isVerticalLeg(sub3(seg.end, seg.start));
}

function worldZ(els: Elements, levelId: string, localZ: number): number {
  return levelElevationOf(els, levelId) + localZ;
}

function isDrainSegment(els: Elements, el: BimElement | undefined): el is RunSegment {
  if (el?.kind !== "run_segment" || el.domain !== "pipe") return false;
  const sys = els[el.systemId];
  return sys?.kind === "mep_system" && (sys.systemKind === "sanitary" || sys.systemKind === "grease_waste");
}

function isVentSegment(els: Elements, el: BimElement | undefined): el is RunSegment {
  if (el?.kind !== "run_segment" || el.domain !== "pipe") return false;
  const sys = els[el.systemId];
  return sys?.kind === "mep_system" && serviceOf(sys.systemKind) === "vent";
}

function isPlumbingFixturePart(els: Elements, part: PartInstance): boolean {
  const def = partDefOf(els, part);
  if (!def || def.category !== "plumbing_fixture") return false;
  if (isCleanoutPart(els, part)) return false;
  return resolveConnectors(def, part.values).some(
    (c) => c.domain === "pipe" && (c.systemKind === "sanitary" || c.systemKind === "grease_waste" || c.systemKind === "indirect_waste"),
  );
}

function fixtureHasOwnVent(els: Elements, part: PartInstance): boolean {
  const def = partDefOf(els, part);
  if (!def) return false;
  for (const c of resolveConnectors(def, part.values)) {
    if (c.domain !== "pipe" || serviceOf(c.systemKind) !== "vent") continue;
    const liveVentNb = runNeighbours(els, `${part.id}#${c.id}`).some((nb) => {
      const target = els[nb];
      return Boolean(target && (isVentSegment(els, target) || target.kind === "run_fitting"));
    });
    if (liveVentNb) return true;
  }
  return false;
}

function fixtureDfu(els: Elements, part: PartInstance): number {
  const def = partDefOf(els, part);
  if (!def) return 0;
  for (const key of ["dfu", "fixture_units"]) {
    const v = readPartParam(def, part, key);
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  }
  for (const c of resolveConnectors(def, part.values)) {
    if (c.domain === "pipe" && (c.systemKind === "sanitary" || c.systemKind === "grease_waste") && typeof c.flow === "number" && c.flow > 0) {
      return c.flow;
    }
  }
  // Fallback from attached load_point if any
  for (const lp of elementsOfKind(els, "load_point")) {
    if (lp.attachedPartId === part.id) return loadPointTotals(els, lp).dfu;
  }
  const text = `${def.familyName} ${def.typeName}`;
  if (WATER_CLOSET_OR_URINAL_RE.test(text)) return 3;
  if (/\b(lavator|hand[- ]?sink)\b/i.test(text)) return 1;
  return 2;
}

function partVentMethod(els: Elements, part: PartInstance): string {
  const def = partDefOf(els, part);
  if (!def) return "";
  const m = readPartParam(def, part, "vent_method");
  if (typeof m === "string" && m.trim()) return m.trim().toLowerCase();
  if (readPartParam(def, part, "circuit_vent") === true) return "circuit";
  if (readPartParam(def, part, "island_vent") === true) return "island";
  if (readPartParam(def, part, "stack_vent") === true || readPartParam(def, part, "waste_stack_vent") === true) return "stack";
  return "";
}

function segmentLabelOf(seg: RunSegment): string {
  return typeof (seg as { label?: unknown }).label === "string" ? String((seg as { label?: unknown }).label) : "";
}

function systemOf(els: Elements, id: string): MepSystem | null {
  const el = els[id];
  return el?.kind === "mep_system" ? el : null;
}

function codeRulesFor(els: Elements, override?: ResolvedPlumbingCodeRules): ResolvedPlumbingCodeRules {
  return override ?? resolvePlumbingCodeRulesFromEntry(projectPlumbingSettings(els));
}

// ------------------------------------------------------------------ 1. Circuit Venting (IPC 914)

/**
 * Checks circuit-vented horizontal branches (IPC 914):
 *  - Detects branches tagged with `vent_method: "circuit"` / `circuit_vent: true` / system name
 *    matching `circuit vent`, OR horizontal sanitary branches serving a battery of >= 3 fixtures
 *    where fixtures share branch-level vent(s) instead of individual fixture vents.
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

    if (branchSegs.length === 0) continue;
    const fixtures = [...fixtureParts.values()];
    // Also discover any vent segments tapping a fixture's vent connector or starting directly on this horizontal branch (within 600 mm).
    for (const seg of elementsOfKind(els, "run_segment")) {
      if (!isVentSegment(els, seg) || ventSegs.has(seg.id)) continue;
      if (fixtures.some((f) => seg.links.start?.elementId === f.id || seg.links.end?.elementId === f.id)) {
        ventSegs.set(seg.id, seg);
        continue;
      }
      const pStart = { x: seg.start.x, y: seg.start.y, z: worldZ(els, seg.levelId, seg.start.z) };
      const pEnd = { x: seg.end.x, y: seg.end.y, z: worldZ(els, seg.levelId, seg.end.z) };
      for (const bs of branchSegs) {
        const bz = worldZ(els, bs.levelId, bs.start.z);
        const ax = bs.end.x - bs.start.x;
        const ay = bs.end.y - bs.start.y;
        const l2 = ax * ax + ay * ay;
        if (l2 < 1) continue;
        for (const p of [pStart, pEnd]) {
          if (Math.abs(p.z - bz) > 600) continue;
          const t = Math.max(0, Math.min(1, ((p.x - bs.start.x) * ax + (p.y - bs.start.y) * ay) / l2));
          const px = bs.start.x + t * ax;
          const py = bs.start.y + t * ay;
          if (Math.hypot(p.x - px, p.y - py) <= 600) {
            ventSegs.set(seg.id, seg);
            break;
          }
        }
        if (ventSegs.has(seg.id)) break;
      }
    }
    const sys = systemOf(els, branchSegs[0]!.systemId);
    const taggedCircuit =
      (sys ? /\bcircuit[- ]?vent/i.test(sys.name) : false) ||
      fixtures.some((p) => partVentMethod(els, p) === "circuit") ||
      [...ventSegs.values()].some((v) => {
        const vs = systemOf(els, v.systemId);
        return (vs ? /\bcircuit[- ]?vent/i.test(vs.name) : false) || /\bcircuit[- ]?vent/i.test(segmentLabelOf(v));
      });

    // Topological battery detection: >= 3 unvented fixtures on a horizontal branch with at least 1 vent tapping the branch directly.
    const unventedFixtures = fixtures.filter((p) => !fixtureHasOwnVent(els, p));
    const isCircuitBranch = taggedCircuit || (unventedFixtures.length >= 3 && ventSegs.size >= 1);
    if (!isCircuitBranch) continue;

    const anchor = branchSegs[0]!;
    const branchMaxIn = Math.max(...branchSegs.map((s) => nominalInOf(s.size)));
    const fixtureCount = taggedCircuit ? Math.max(fixtures.length, unventedFixtures.length) : unventedFixtures.length;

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
    for (const vs of ventSegs.values()) {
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
      if (hasUpperDrainage && ventSegs.size < 2) {
        findings.push({
          kind: "circuit_vent",
          code: "circuit_vent_relief_missing",
          severity: "warning",
          elementIds: [anchor.id, ...connectedStacks.keys()],
          anchorId: anchor.id,
          message: `Circuit-vented branch ${runLabel(els, anchor)} joins a stack receiving upper-story drainage with no relief vent (${ventSegs.size} vent connection found; ${code} / IPC 914.4)`,
          cite: `${code} / IPC 914.4`,
          fixHint: "add a relief vent between the most downstream fixture on the circuit-vented branch and the soil/waste stack",
        });
      }
    }
  }

  return findings;
}

// ------------------------------------------------------------------ 2. Island Fixture Venting (IPC 916)

/**
 * Checks island fixture vents (IPC 916):
 *  - Identifies fixtures/runs marked `vent_method: "island"` / `island_vent: true` or
 *    named/described as an island sink/vent, or vent runs looping down below a fixture's
 *    drain elevation (foot vent).
 *  - Prohibits water closets and urinals (`venting.islandVentProhibitWaterCloset`),
 *    requires return/foot vent rising above the fixture's flood-level rim (`venting.islandVentRequireReturnVent`),
 *    and requires cleanout access on the island drain/vent loop (`venting.islandVentRequireCleanout`).
 */
export function checkIslandVenting(model: Pick<ModelState, "elements">, rulesOverride?: ResolvedPlumbingCodeRules): readonly VentingFinding[] {
  const els = model.elements;
  const rules = codeRulesFor(els, rulesOverride);
  const vr = rules.venting;
  const code = rules.codeBasis;
  const findings: VentingFinding[] = [];

  for (const part of elementsOfKind(els, "part")) {
    const def = partDefOf(els, part);
    if (!def || !isPlumbingFixturePart(els, part)) continue;
    const method = partVentMethod(els, part);
    const words = readPartText(def, part);
    const taggedIsland = method === "island" || /\bisland[- ]?(sink|fixture|vent|lav)/i.test(words);

    // Also detect an island loop topologically: fixture vent rises then drops back down below fixture offset (U-loop foot vent)
    let hasLoopVent = false;
    let maxVentZ = Number.NEGATIVE_INFINITY;
    let hasCleanoutNearby = false;
    const fixtureBaseZ = levelElevationOf(els, part.levelId) + part.offsetMm;
    const fixtureRimZ = fixtureBaseZ + (typeof def.typeValues.height === "number" ? def.typeValues.height : 850);

    const ventSeedNodes: string[] = [];
    const drainSeedNodes: string[] = [];
    for (const c of resolveConnectors(def, part.values)) {
      if (c.domain !== "pipe") continue;
      for (const nb of runNeighbours(els, `${part.id}#${c.id}`)) {
        const nbId = nb.includes("#") ? nb.slice(0, nb.indexOf("#")) : nb;
        if (serviceOf(c.systemKind) === "vent") ventSeedNodes.push(nbId);
        if (c.systemKind === "sanitary" || c.systemKind === "grease_waste") drainSeedNodes.push(nbId);
      }
    }

    const walkLocal = (seeds: readonly string[], maxHops: number, onNode: (el: BimElement) => void) => {
      const seen = new Set<string>([part.id, ...seeds]);
      const queue: Array<{ id: string; depth: number }> = seeds.map((id) => ({ id, depth: 0 }));
      while (queue.length > 0) {
        const { id, depth } = queue.shift() as { id: string; depth: number };
        const cleanId = id.includes("#") ? id.slice(0, id.indexOf("#")) : id;
        const el = els[cleanId];
        if (!el) continue;
        onNode(el);
        if (depth >= maxHops) continue;
        for (const nb of runNeighbours(els, id)) {
          if (seen.has(nb)) continue;
          seen.add(nb);
          queue.push({ id: nb, depth: depth + 1 });
        }
      }
    };

    let ventDropsBelowBase = false;
    let ventRisesAboveRim = false;
    let ventTaggedIsland = false;
    walkLocal(ventSeedNodes, 12, (el) => {
      if (isCleanoutPart(els, el) || isCleanoutFitting(el)) hasCleanoutNearby = true;
      if (isVentSegment(els, el)) {
        const vs = systemOf(els, el.systemId);
        if (/\bisland/i.test(segmentLabelOf(el)) || (vs && /\bisland/i.test(vs.name))) ventTaggedIsland = true;
        const z1 = levelElevationOf(els, el.levelId) + el.start.z;
        const z2 = levelElevationOf(els, el.levelId) + el.end.z;
        maxVentZ = Math.max(maxVentZ, z1, z2);
        if (Math.min(z1, z2) < fixtureBaseZ - 150) ventDropsBelowBase = true;
        if (Math.max(z1, z2) >= fixtureRimZ + 150) ventRisesAboveRim = true;
      }
    });
    if (ventDropsBelowBase && ventSeedNodes.length > 0) hasLoopVent = true;
    const isIslandFixture = taggedIsland || hasLoopVent || ventTaggedIsland;
    if (!isIslandFixture) continue;

    // Also inspect local drain segments and nearby cleanout parts (within 6 ft horizontally) for cleanouts (IPC 916.2 / 916.3)
    walkLocal(drainSeedNodes, 6, (el) => {
      if (isCleanoutPart(els, el) || isCleanoutFitting(el)) hasCleanoutNearby = true;
    });
    if (!hasCleanoutNearby) {
      for (const co of elementsOfKind(els, "part")) {
        if (!isCleanoutPart(els, co)) continue;
        if (Math.hypot(co.position.x - part.position.x, co.position.y - part.position.y) <= 6 * 304.8) {
          hasCleanoutNearby = true;
          break;
        }
      }
    }

    const partName = part.mark.trim() || part.id;

    // 1. Prohibited fixtures (WC / urinal) on island fixture vent (IPC 916.1)
    if (vr.islandVentProhibitWaterCloset && WATER_CLOSET_OR_URINAL_RE.test(words)) {
      findings.push({
        kind: "island_vent",
        code: "island_vent_prohibited_fixture",
        severity: "error",
        elementIds: [part.id],
        anchorId: part.id,
        message: `${partName} is a water closet/urinal and cannot use an island fixture vent; island venting is restricted to sinks and lavatories (${code} / IPC 916.1)`,
        cite: `${code} / IPC 916.1`,
        fixHint: "provide a conventional individual, wet, or circuit vent instead of an island fixture vent",
      });
    }

    // 2. Return / foot vent must rise above flood-level rim (IPC 916.2)
    if (vr.islandVentRequireReturnVent && (ventSeedNodes.length === 0 || !ventRisesAboveRim)) {
      findings.push({
        kind: "island_vent",
        code: "island_vent_return_missing",
        severity: "error",
        elementIds: [part.id],
        anchorId: part.id,
        message: `Island fixture ${partName} has no return/foot vent rising at least 6" above the fixture flood-level rim (${code} / IPC 916.2)`,
        cite: `${code} / IPC 916.2`,
        fixHint: "route the island loop vent down to a foot vent and extend a vertical vent at least 6 in. above the flood-level rim before connecting to a vent stack",
      });
    }

    // 3. Cleanouts required on island fixture vent / drain loop (IPC 916.2 / 916.3)
    if (vr.islandVentRequireCleanout && !hasCleanoutNearby) {
      findings.push({
        kind: "island_vent",
        code: "island_vent_cleanout_missing",
        severity: "warning",
        elementIds: [part.id],
        anchorId: part.id,
        message: `Island fixture ${partName} has no cleanout on its fixture drain or foot vent loop (${code} / IPC 916.2)`,
        cite: `${code} / IPC 916.2`,
        fixHint: "install cleanouts on the island fixture drain and foot vent for rodding access",
      });
    }
  }

  return findings;
}

// ------------------------------------------------------------------ 3. Stack Venting (IPC 910 / 913)

/**
 * Checks stack-vented vertical soil/waste stacks (IPC 910 / Waste Stack Vent IPC 913):
 *  - Detects stacks explicitly marked `vent_method: "stack"` / `stack_vent: true` / `waste_stack_vent: true`,
 *    OR vertical sanitary stacks serving >= 2 unvented fixtures without individual/branch vents.
 *  - Checks max stories/branch intervals (`venting.stackVentMaxStories`, default 1 for IPC 910.1),
 *    stack vent continuation diameter >= stack diameter (IPC 910.4),
 *    and total DFU within `venting.stackVentMaxDfu` or IPC Table 913.4 limits.
 */
export function checkStackVenting(model: Pick<ModelState, "elements">, rulesOverride?: ResolvedPlumbingCodeRules): readonly VentingFinding[] {
  const els = model.elements;
  const rules = codeRulesFor(els, rulesOverride);
  const vr = rules.venting;
  const code = rules.codeBasis;
  const findings: VentingFinding[] = [];

  const verticalDrains = elementsOfKind(els, "run_segment").filter((s) => isDrainSegment(els, s) && isVertical(s));
  const visitedStack = new Set<string>();

  for (const seed of verticalDrains) {
    if (visitedStack.has(seed.id)) continue;

    // Collect contiguous vertical stack segments
    const stackSegs: RunSegment[] = [];
    const queue: string[] = [seed.id];
    const localStack = new Set<string>([seed.id]);
    while (queue.length > 0) {
      const id = queue.shift() as string;
      const el = els[id];
      if (isDrainSegment(els, el) && isVertical(el)) {
        visitedStack.add(el.id);
        stackSegs.push(el);
      } else if (el?.kind !== "run_fitting") {
        continue;
      }
      for (const nb of runNeighbours(els, id)) {
        if (localStack.has(nb) || nb.includes("#")) continue;
        const nbEl = els[nb];
        if ((isDrainSegment(els, nbEl) && isVertical(nbEl)) || nbEl?.kind === "run_fitting") {
          localStack.add(nb);
          queue.push(nb);
        }
      }
    }
    if (stackSegs.length === 0) continue;

    // Find connected stack vent(s) above the stack and unvented fixtures feeding the stack directly (within short branch hops, no branch vent).
    const stackVentSegs = new Map<string, RunSegment>();
    const unventedFixtures = new Map<string, PartInstance>();
    let explicitStackVent = false;
    const branchSeen = new Set<string>(localStack);
    const branchQueue: Array<{ id: string; depth: number; sawBranchVent: boolean }> = [];

    for (const id of localStack) {
      for (const nb of runNeighbours(els, id)) {
        if (branchSeen.has(nb)) continue;
        branchSeen.add(nb);
        const nbEl = els[nb];
        if (isVentSegment(els, nbEl)) {
          stackVentSegs.set(nbEl.id, nbEl);
          const vs = systemOf(els, nbEl.systemId);
          if (vs && /\bstack[- ]?vent/i.test(vs.name)) explicitStackVent = true;
        } else {
          branchQueue.push({ id: nb, depth: 1, sawBranchVent: false });
        }
      }
    }
    // Also discover any vent continuation rising from the top of the vertical stack within 600 mm (cross-system stack-to-vent transition).
    let topZ = -Infinity;
    let topX = 0;
    let topY = 0;
    for (const s of stackSegs) {
      const zA = worldZ(els, s.levelId, s.start.z);
      const zB = worldZ(els, s.levelId, s.end.z);
      if (zA > topZ) { topZ = zA; topX = s.start.x; topY = s.start.y; }
      if (zB > topZ) { topZ = zB; topX = s.end.x; topY = s.end.y; }
    }
    for (const vs of elementsOfKind(els, "run_segment")) {
      if (!isVentSegment(els, vs) || stackVentSegs.has(vs.id)) continue;
      const dStart = Math.hypot(vs.start.x - topX, vs.start.y - topY, worldZ(els, vs.levelId, vs.start.z) - topZ);
      const dEnd = Math.hypot(vs.end.x - topX, vs.end.y - topY, worldZ(els, vs.levelId, vs.end.z) - topZ);
      if (Math.min(dStart, dEnd) <= 600) {
        stackVentSegs.set(vs.id, vs);
        const vsSys = systemOf(els, vs.systemId);
        if ((vsSys && /\bstack[- ]?vent/i.test(vsSys.name)) || /\bstack[- ]?vent/i.test(segmentLabelOf(vs))) {
          explicitStackVent = true;
        }
      }
    }

    while (branchQueue.length > 0) {
      const { id, depth, sawBranchVent } = branchQueue.shift() as { id: string; depth: number; sawBranchVent: boolean };
      const hash = id.indexOf("#");
      if (hash >= 0) {
        const part = els[id.slice(0, hash)];
        if (part?.kind === "part" && isPlumbingFixturePart(els, part)) {
          if (partVentMethod(els, part) === "stack") explicitStackVent = true;
          if (!sawBranchVent && !fixtureHasOwnVent(els, part)) {
            unventedFixtures.set(part.id, part);
          }
        }
        continue;
      }
      const el = els[id];
      if (!el) continue;
      if (isVentSegment(els, el)) {
        // Branch has its own vent, so fixtures beyond it are branch/circuit/wet vented, not stack-vented.
        continue;
      }
      if (depth >= 10) continue;
      const nextSawVent = sawBranchVent || runNeighbours(els, id).some((n) => isVentSegment(els, els[n]));
      for (const nb of runNeighbours(els, id)) {
        if (branchSeen.has(nb)) continue;
        branchSeen.add(nb);
        branchQueue.push({ id: nb, depth: depth + 1, sawBranchVent: nextSawVent });
      }
    }

    const sys = systemOf(els, stackSegs[0]!.systemId);
    if (sys && /\bstack[- ]?vent/i.test(sys.name)) explicitStackVent = true;
    const fixtures = [...unventedFixtures.values()];
    if (!explicitStackVent && fixtures.length < 2) continue;

    const anchor = stackSegs[0]!;
    const stackMaxIn = Math.max(...stackSegs.map((s) => nominalInOf(s.size)));
    const distinctLevels = new Set<string>(fixtures.map((f) => f.levelId));

    // 1. Max stories / branch intervals for unvented stack venting (IPC 910.1: default 1 story)
    if (distinctLevels.size > vr.stackVentMaxStories) {
      findings.push({
        kind: "stack_vent",
        code: "stack_vent_too_many_stories",
        severity: "error",
        elementIds: [anchor.id, ...fixtures.map((f) => f.id)],
        anchorId: anchor.id,
        message: `Stack-vented stack ${runLabel(els, anchor)} serves unvented fixtures across ${distinctLevels.size} levels (max ${vr.stackVentMaxStories} for stack venting without individual/revent/relief vents; ${code} / IPC 910.1)`,
        cite: `${code} / IPC 910.1`,
        fixHint: "add individual, wet, or branch vents for lower-story fixtures discharging into a multi-story soil/waste stack",
      });
    }

    // 2. Stack vent continuation must be at least the stack diameter (IPC 910.4 / 913.3)
    for (const sv of stackVentSegs.values()) {
      const svIn = nominalInOf(sv.size);
      if (svIn + 1e-6 < stackMaxIn) {
        findings.push({
          kind: "stack_vent",
          code: "stack_vent_undersized",
          severity: "error",
          elementIds: [sv.id, anchor.id],
          anchorId: sv.id,
          message: `Stack vent ${runLabel(els, sv)} (${Math.round(svIn * 100) / 100}") is smaller than the ${Math.round(stackMaxIn * 100) / 100}" stack it continues (${code} / IPC 910.4 / 913.3)`,
          cite: `${code} / IPC 910.4`,
          fixHint: `extend the stack vent full-size (${Math.round(stackMaxIn * 100) / 100}") to the vent terminal`,
        });
      }
    }

    // 3. Stack vent DFU capacity (project override or IPC Table 913.4)
    const totalDfu = fixtures.reduce((sum, f) => sum + fixtureDfu(els, f), 0);
    const maxDfu =
      vr.stackVentMaxDfu ??
      IPC_913_4_MAX_DFU.find((row) => stackMaxIn <= row.sizeIn + 1e-6)?.maxDfu ??
      100;
    if (totalDfu > maxDfu + 1e-6) {
      findings.push({
        kind: "stack_vent",
        code: "stack_vent_over_dfu",
        severity: "error",
        elementIds: [anchor.id, ...fixtures.map((f) => f.id)],
        anchorId: anchor.id,
        message: `Stack-vented stack ${runLabel(els, anchor)} (${Math.round(stackMaxIn * 100) / 100}") carries ${Math.round(totalDfu * 10) / 10} DFU, exceeding the ${maxDfu} DFU limit (${code} / IPC Table 913.4)`,
        cite: `${code} / IPC Table 913.4`,
        fixHint: "upsize the waste stack or add individual/branch vents to the fixtures",
      });
    }
  }

  return findings;
}

// ------------------------------------------------------------------ 4. IPC Trap Venting Compliance (IPC 901.2 / 909.1 / 912)

const BATHROOM_GROUP_WET_VENT_RE = /\b(water[- ]?closet|toilet|wc|urinal|shower|tub|bathtub|floor[- ]?drain)\b/i;
const WET_VENT_SOURCE_RE = /\b(lavator\w*|lav|hand[- ]?sink)\b/i;

/**
 * Verifies that every connected sanitary/grease plumbing fixture trap is properly vented
 * per IPC Chapter 9:
 *  - Individual / common dry vent attached to the fixture's vent connector (IPC 910 / 911), OR
 *  - Horizontal bathroom-group wet vent from a dry-vented lavatory on the SAME horizontal
 *    branch / story (IPC 912), OR
 *  - Branch / circuit vent tapping the fixture's horizontal drainage branch (IPC 914 / 915), OR
 *  - Compliant single-story waste/soil stack vent extending full-size upward to a vent (IPC 910 / 913).
 *
 * Unvented fixtures (especially upper-level fixtures draining into a soil stack with no
 * vent branch tying into the vent stack) are flagged with `unvented_fixture_trap`.
 */
export function checkTrapVenting(model: Pick<ModelState, "elements">, rulesOverride?: ResolvedPlumbingCodeRules): readonly VentingFinding[] {
  const els = model.elements;
  const rules = codeRulesFor(els, rulesOverride);
  const code = rules.codeBasis;
  const findings: VentingFinding[] = [];

  for (const part of elementsOfKind(els, "part")) {
    if (part.planned !== undefined) continue;
    if (!isPlumbingFixturePart(els, part)) continue;
    const def = partDefOf(els, part);
    if (!def) continue;

    // Must actually be connected to a sanitary or grease_waste drain (unrouted placeholders are checked separately)
    const drainSeeds: string[] = [];
    for (const c of resolveConnectors(def, part.values)) {
      if (c.domain !== "pipe" || (c.systemKind !== "sanitary" && c.systemKind !== "grease_waste")) continue;
      for (const nb of runNeighbours(els, `${part.id}#${c.id}`)) drainSeeds.push(nb);
    }
    if (drainSeeds.length === 0) continue;

    // 1. Direct individual / common vent on this fixture
    if (fixtureHasOwnVent(els, part)) continue;

    // 2. Walk this fixture's SAME-STORY horizontal drainage branch (stop at multi-story vertical soil stacks >= 1800 mm!)
    const seen = new Set<string>([part.id, ...drainSeeds]);
    const queue: string[] = [...drainSeeds];
    const sameBranchFixtures: PartInstance[] = [];
    let hasBranchVent = false;
    let joinedMultiStoryStack = false;
    let hasSingleStoryStackVent = false;

    while (queue.length > 0) {
      const node = queue.shift() as string;
      const hash = node.indexOf("#");
      if (hash >= 0) {
        const pid = node.slice(0, hash);
        if (pid === part.id) continue;
        const other = els[pid];
        if (other?.kind === "part" && isPlumbingFixturePart(els, other)) {
          sameBranchFixtures.push(other);
        }
        continue;
      }
      const el = els[node];
      if (!el) continue;
      if (el.kind === "run_segment") {
        const ventFlag: boolean = isVentSegment(els, el);
        if (ventFlag) {
          hasBranchVent = true;
          continue;
        }
        const drainFlag: boolean = isDrainSegment(els, el);
        if (!drainFlag) continue;
        if (isVertical(el)) {
          const riseMm = Math.abs(el.end.z - el.start.z);
          if (riseMm >= 1800) {
            joinedMultiStoryStack = true;
            // Check if top of this stack continues directly into a vent segment (stack vent)
            const topZ = Math.max(worldZ(els, el.levelId, el.start.z), worldZ(els, el.levelId, el.end.z));
            const topX = worldZ(els, el.levelId, el.start.z) >= worldZ(els, el.levelId, el.end.z) ? el.start.x : el.end.x;
            const topY = worldZ(els, el.levelId, el.start.z) >= worldZ(els, el.levelId, el.end.z) ? el.start.y : el.end.y;
            for (const vs of elementsOfKind(els, "run_segment")) {
              if (!isVentSegment(els, vs)) continue;
              const dA = Math.hypot(vs.start.x - topX, vs.start.y - topY, worldZ(els, vs.levelId, vs.start.z) - topZ);
              const dB = Math.hypot(vs.end.x - topX, vs.end.y - topY, worldZ(els, vs.levelId, vs.end.z) - topZ);
              if (Math.min(dA, dB) <= 600) {
                hasSingleStoryStackVent = true;
                break;
              }
            }
            continue; // Do NOT cross into another story's fixtures!
          }
        }
      } else if (el.kind !== "run_fitting") {
        continue;
      }
      for (const nb of runNeighbours(els, node)) {
        if (seen.has(nb)) continue;
        seen.add(nb);
        queue.push(nb);
      }
    }

    // Direct branch / circuit vent tapping this horizontal branch
    if (hasBranchVent) continue;

    // IPC 912 horizontal wet venting: bathroom-group fixture (WC, urinal, shower/tub, FD) sharing
    // the SAME horizontal branch on the SAME floor with a dry-vented lavatory!
    const words = readPartText(def, part);
    const isBathroomWetVentCandidate = BATHROOM_GROUP_WET_VENT_RE.test(words);
    if (isBathroomWetVentCandidate) {
      const hasSameFloorVentedLav = sameBranchFixtures.some((other) => {
        if (other.levelId !== part.levelId) return false;
        if (!fixtureHasOwnVent(els, other)) return false;
        const oDef = partDefOf(els, other);
        return oDef ? WET_VENT_SOURCE_RE.test(readPartText(oDef, other)) : false;
      });
      if (hasSameFloorVentedLav) continue;
    }

    // IPC 910 / 913 single-story stack venting (only when not on a multi-story unvented stack)
    if (hasSingleStoryStackVent && !joinedMultiStoryStack) continue;

    const partName = part.mark.trim() || part.id;
    findings.push({
      kind: "trap_vent",
      code: "unvented_fixture_trap",
      severity: "error",
      elementIds: [part.id],
      anchorId: part.id,
      message: `${partName} drains to sanitary/waste with no vent branch, horizontal wet vent (IPC 912), or circuit vent protecting its trap (${code} / IPC 901.2 / 909.1)`,
      cite: `${code} / IPC 901.2`,
      fixHint: `connect ${partName}'s vent port to a branch vent header tied into the vent stack (VTR), or wet-vent via a dry-vented lavatory on the same horizontal bathroom-group branch`,
    });
  }

  return findings;
}

/** Runs circuit, island, stack, and trap venting checks together. */
export function checkAllPlumbingVenting(model: Pick<ModelState, "elements">, rulesOverride?: ResolvedPlumbingCodeRules): readonly VentingFinding[] {
  const rules = codeRulesFor(model.elements, rulesOverride);
  return [
    ...checkCircuitVenting(model, rules),
    ...checkIslandVenting(model, rules),
    ...checkStackVenting(model, rules),
    ...checkTrapVenting(model, rules),
  ];
}
