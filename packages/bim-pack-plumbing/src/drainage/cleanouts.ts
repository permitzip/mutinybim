import {
  add3,
  elementsOfKind,
  insertPartOnRun,
  len3,
  levelElevationOf,
  nominalInOf,
  runLabel,
  runNeighbours,
  scale3,
  segmentAxis,
  serviceOf,
  straightPiece,
  sub3,
  type BimElement,
  type Command,
  type EditBatchCommand,
  type ElementId,
  type GhostPlacement,
  type ModelState,
  type PartTypeDefinition,
  type ProposerAnswer,
  type ProposerDef,
  type ProposerRequest,
  type RunSegment,
} from "@permitzip/bim-kernel";
import { builtinPartType, executeCommand } from "@permitzip/bim-kernel";
import { isPackRefusal } from "@permitzip/bim-kernel/packs";
import { sewerConnectionOf } from "./read";
import { CLEANOUT_PROPOSAL_WORDS } from "../ui";
import { projectPlumbingSettings } from "../routing/pipe/plumbing-catalog";
import { resolvePlumbingCodeRulesFromEntry, type CleanoutSpacingBand } from "../routing/pipe/plumbing-settings";

/**
 * Cleanouts proposed on a selected drain (round 14 P14). The drain is walked
 * from the selected pieces along its own ends — through bends, transitions
 * and in-line parts, never along branches — and cleanouts are proposed as
 * ghosts where they are usually wanted:
 *
 *   - the upper end of the horizontal drain (also the base of a stack that turns into it),
 *   - each change of direction greater than 45°,
 *   - every 100 ft of developed length,
 *   - where the drain meets the sewer connection.
 *
 * A spot that already has a cleanout within 3 ft is skipped. Approve puts
 * each cleanout on the pipe through the kernel's `insertPartOnRun`, all in
 * one undo step. Firm or code specifics (spacing for small drains, a
 * jurisdiction's amendments) are the firm's to set; the spacing here is an
 * option with this default.
 */

export const CLEANOUT_PROPOSER_ID = "plumbing.cleanouts";
/** The starter in-line cleanout (4"); other sizes are the same type at the drain's size. */
export const CLEANOUT_INLINE_TYPE_ID = "builtin:plumbing-cleanout-inline@1";

const FT = 304.8;
const IN = 25.4;
const DEFAULT_SPACING_FT = 100;
/** Minimum center-to-center clearance (mm) between two cleanouts so fittings never overlap. */
const CLEANOUT_OVERLAP_CLEARANCE_MM = 600;
/** Clear distance from a bend or an end to the cleanout's near face. */
const CLEAR_MM = 150;

/**
 * Default per-size horizontal drain cleanout spacing (IPC 708.1 / UPC 707.4):
 * 50 ft for horizontal drains <= 3", 100 ft for >= 4". Overridable per-call
 * (`options.spacingFt` or `options.spacingBySize`) or via project
 * `plumbing_settings` (`cleanoutSpacingFt` / `cleanoutSpacingBySize`).
 */
export const DEFAULT_CLEANOUT_SPACING_BY_SIZE: readonly CleanoutSpacingBand[] = [
  { maxNominalIn: 3, spacingFt: 50 },
  { maxNominalIn: 1000, spacingFt: DEFAULT_SPACING_FT },
];

export interface CleanoutSpacingOptions {
  /** Flat override (ft) for all drain sizes. */
  readonly spacingFt?: number;
  /** Per-size bands (`maxNominalIn` ascending -> `spacingFt`). */
  readonly spacingBySize?: readonly CleanoutSpacingBand[];
}

/** Resolve maximum developed cleanout spacing (ft) for a horizontal drain of `nominalIn`. */
export function cleanoutSpacingForSizeFt(nominalIn: number, options: CleanoutSpacingOptions = {}): number {
  if (typeof options.spacingFt === "number" && Number.isFinite(options.spacingFt) && options.spacingFt > 0) {
    return options.spacingFt;
  }
  const bands = options.spacingBySize && options.spacingBySize.length > 0 ? options.spacingBySize : DEFAULT_CLEANOUT_SPACING_BY_SIZE;
  const sorted = [...bands]
    .filter((b) => Number.isFinite(b.maxNominalIn) && b.maxNominalIn > 0 && Number.isFinite(b.spacingFt) && b.spacingFt > 0)
    .sort((a, b) => a.maxNominalIn - b.maxNominalIn);
  const matched = sorted.find((b) => nominalIn <= b.maxNominalIn + 1e-6);
  return matched?.spacingFt ?? sorted[sorted.length - 1]?.spacingFt ?? DEFAULT_SPACING_FT;
}

function parseSpacingBands(raw: unknown): readonly CleanoutSpacingBand[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CleanoutSpacingBand[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const maxNominalIn = (item as Record<string, unknown>).maxNominalIn;
    const spacingFt = (item as Record<string, unknown>).spacingFt;
    if (typeof maxNominalIn === "number" && Number.isFinite(maxNominalIn) && maxNominalIn > 0 && typeof spacingFt === "number" && Number.isFinite(spacingFt) && spacingFt > 0) {
      out.push({ maxNominalIn, spacingFt });
    }
  }
  return out.length > 0 ? out : undefined;
}

type Elements = Readonly<Record<string, BimElement>>;

export type CleanoutSpot = "upper_end" | "direction_change" | "spacing" | "sewer_connection";

/** A proposed cleanout: where it goes on which pipe, as the generic ghost plus the run position Approve needs. */
export interface CleanoutGhost extends GhostPlacement {
  readonly segmentId: ElementId;
  /** Along the pipe from its start (mm): where the cleanout's middle goes. */
  readonly atMm: number;
  readonly spot: CleanoutSpot;
  /** The in-line cleanout type at this drain's size. */
  readonly partType: PartTypeDefinition;
}

export interface CleanoutAnswer extends ProposerAnswer {
  readonly ghosts: readonly CleanoutGhost[];
}

interface Piece {
  readonly seg: RunSegment;
  /** True when flow runs from the piece's end to its start (we walked it backwards). */
  readonly reversed: boolean;
  /** The fitting or part we arrived through (null for the first piece). */
  readonly via: BimElement | null;
}

function drainPiece(elements: Elements, id: string): RunSegment | null {
  const el = elements[id];
  if (el?.kind !== "run_segment" || el.domain !== "pipe") return null;
  const system = elements[el.systemId];
  return system?.kind === "mep_system" && serviceOf(system.systemKind) === "drainage" ? el : null;
}

const upright = (seg: RunSegment): boolean => {
  const d = sub3(seg.end, seg.start);
  return Math.abs(d.z) > Math.hypot(d.x, d.y);
};

/** The next drain piece from `seg`'s `end`: directly, through a two-port fitting, or through a part's in-line pair. */
function stepFrom(elements: Elements, seg: RunSegment, end: "start" | "end"): { seg: RunSegment; arrived: "start" | "end"; via: BimElement | null } | null {
  const link = seg.links[end];
  if (!link) return null;
  const next = elements[link.elementId];
  if (next?.kind === "run_segment") return link.port === "start" || link.port === "end" ? { seg: next, arrived: link.port, via: null } : null;
  let out: { elementId: string; port: string } | undefined;
  if (next?.kind === "run_fitting" && !next.host && next.ports.length === 2) out = next.ports.find((p) => p.id !== link.port)?.link;
  if (next?.kind === "part") {
    const others = Object.entries(next.links ?? {}).filter(([port]) => port !== link.port);
    if (others.length === 1) out = others[0]?.[1];
  }
  const target = out ? drainPiece(elements, out.elementId) : null;
  if (!out || !target || (out.port !== "start" && out.port !== "end") || target.systemId !== seg.systemId) return null;
  return { seg: target, arrived: out.port, via: next ?? null };
}

/** The selected drain, upstream first: the horizontal pieces joined end to end with the selection. */
export function drainLine(elements: Elements, selected: readonly string[]): Piece[] {
  const start = selected.map((id) => drainPiece(elements, id)).find((s): s is RunSegment => s !== null && !upright(s));
  if (!start) return [];
  const seen = new Set<string>([start.id]);
  const walk = (from: RunSegment, end: "start" | "end"): Array<{ seg: RunSegment; arrived: "start" | "end"; via: BimElement | null }> => {
    const out: Array<{ seg: RunSegment; arrived: "start" | "end"; via: BimElement | null }> = [];
    let cur = from;
    let leave = end;
    for (let guard = 0; guard < 10_000; guard += 1) {
      const s = stepFrom(elements, cur, leave);
      if (!s || seen.has(s.seg.id) || upright(s.seg)) break;
      seen.add(s.seg.id);
      out.push(s);
      cur = s.seg;
      leave = s.arrived === "start" ? "end" : "start";
    }
    return out;
  };
  const forward = walk(start, "end");
  const backward = walk(start, "start");
  // In start→end order of `start`: backward pieces reversed, then start, then forward.
  const ordered: Array<{ seg: RunSegment; reversed: boolean; via: BimElement | null }> = [];
  for (let i = backward.length - 1; i >= 0; i -= 1) {
    const b = backward[i];
    if (!b) continue;
    // Walking backwards we arrived at b's end that faces `start`: it runs start→end along the line when we arrived at its end.
    ordered.push({ seg: b.seg, reversed: b.arrived !== "end", via: null });
  }
  ordered.push({ seg: start, reversed: false, via: null });
  for (const f of forward) ordered.push({ seg: f.seg, reversed: f.arrived !== "start", via: f.via });
  // Flow runs downhill: the line's higher end is upstream.
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (!first || !last) return [];
  const zOf = (p: { seg: RunSegment; reversed: boolean }, which: "head" | "tail") => {
    const end = (which === "head") !== p.reversed ? "start" : "end";
    return levelElevationOf(elements, p.seg.levelId) + p.seg[end].z;
  };
  const flipped = zOf(last, "tail") > zOf(first, "head") + 0.5;
  const line = flipped ? [...ordered].reverse().map((p) => ({ ...p, reversed: !p.reversed })) : ordered;
  // `via` is what joins a piece to the one before it in flow order.
  return line.map((p, i) => ({ seg: p.seg, reversed: p.reversed, via: i === 0 ? null : joinBetween(elements, line[i - 1]?.seg, p.seg) }));
}

function joinBetween(elements: Elements, a: RunSegment | undefined, b: RunSegment): BimElement | null {
  if (!a) return null;
  for (const end of ["start", "end"] as const) {
    const link = a.links[end];
    if (!link) continue;
    if (link.elementId === b.id) return null;
    const el = elements[link.elementId];
    if (el?.kind === "run_fitting" && el.ports.some((p) => p.link?.elementId === b.id)) return el;
    if (el?.kind === "part" && Object.values(el.links ?? {}).some((l) => l.elementId === b.id)) return el;
  }
  return null;
}

export const isCleanoutPart = (elements: Elements, el: BimElement | null | undefined): boolean => {
  if (el?.kind !== "part") return false;
  const type = elements[el.typeId];
  if (type?.kind === "part_type") {
    if (/cleanout/i.test(`${type.definition.familyName} ${type.definition.typeName}`)) return true;
    const starter = type.definition.typeValues.default_connection_type;
    if (typeof starter === "string" && /^(FCO|WCO|CO)$/i.test(starter.trim())) return true;
  }
  return /cleanout/i.test(el.typeId) || /^(FCO|WCO|CO)(?:[-_\s]|\d|$)/i.test(el.mark.trim());
};

export const isCleanoutFitting = (el: BimElement | null | undefined): boolean => {
  return el?.kind === "run_fitting" && /cleanout/i.test(el.family ?? "");
};

/** The in-line cleanout type at a drain size. */
export function cleanoutInlineType(nominalIn: number): { readonly typeId: string; readonly definition: PartTypeDefinition } | null {
  const base = builtinPartType(CLEANOUT_INLINE_TYPE_ID);
  if (!base) return null;
  if (Math.abs(nominalIn - 4) < 0.01) return { typeId: CLEANOUT_INLINE_TYPE_ID, definition: base.definition };
  const label = `${Math.round(nominalIn * 100) / 100}"`;
  return {
    typeId: `plumbing.cleanout_inline.${String(Math.round(nominalIn * 100)).padStart(4, "0")}`,
    definition: { ...base.definition, typeName: `${label} wye with plug`, typeValues: { ...base.definition.typeValues, connection_size: nominalIn * IN } },
  };
}

const feet = (mm: number) => `${Math.round((mm / FT) * 10) / 10} ft`;

/** Propose cleanouts on the drain the selection is on. `roomIds` are the selected pieces (the proposer point's "where"). */
export function proposeCleanouts(model: Pick<ModelState, "elements" | "settings">, request: Pick<ProposerRequest, "roomIds" | "options">): CleanoutAnswer | { readonly refused: string } {
  const elements = model.elements;
  const line = drainLine(elements, request.roomIds);
  if (line.length === 0) return { refused: "Select a level drain pipe to propose cleanouts on" };
  const projectSettings = projectPlumbingSettings(elements);
  const codeRules = resolvePlumbingCodeRulesFromEntry(projectSettings);
  const optSpacingFt = typeof request.options?.spacingFt === "number" && request.options.spacingFt > 0 ? request.options.spacingFt : undefined;
  const optBands = parseSpacingBands(request.options?.spacingBySize);
  const spacingOptions: CleanoutSpacingOptions =
    optSpacingFt !== undefined
      ? { spacingFt: optSpacingFt }
      : optBands !== undefined
        ? { spacingBySize: optBands }
        : projectSettings?.cleanoutSpacingFt !== undefined && !projectSettings?.codeRules?.cleanouts?.spacingBySize
          ? { spacingFt: codeRules.cleanouts.maxSpacingFt }
          : { spacingBySize: codeRules.cleanouts.spacingBySize };
  const maxTurnDeg = codeRules.cleanouts.maxDirectionChangeDeg;
  const nearExistingMm = Math.max(CLEANOUT_OVERLAP_CLEARANCE_MM, codeRules.cleanouts.existingClearanceFt * FT);
  const notes: string[] = [];
  const raw: Array<{ piece: Piece; fromHeadMm: number; spot: CleanoutSpot; reason: string }> = [];
  const lengths = line.map((p) => len3(sub3(p.seg.end, p.seg.start)));
  const name = (p: Piece) => runLabel(elements, p.seg);

  const first = line[0];
  if (first) raw.push({ piece: first, fromHeadMm: CLEAR_MM, spot: "upper_end", reason: `the upper end of the drain (${name(first)})` });
  let sinceMm = 0;
  let cumulativeTurnDeg = 0;
  line.forEach((p, i) => {
    const total = lengths[i] ?? 0;
    const pieceSpacingFt = cleanoutSpacingForSizeFt(nominalInOf(p.seg.size), spacingOptions);
    const pieceSpacingMm = pieceSpacingFt * FT;
    if (i > 0 && p.via?.kind === "run_fitting" && p.via.fittingType === "elbow") {
      const deg = p.via.angleDeg ?? 90;
      cumulativeTurnDeg += deg;
      if (cumulativeTurnDeg > maxTurnDeg + 1e-6) {
        const prev = line[i - 1];
        if (prev) {
          raw.push({
            piece: prev,
            fromHeadMm: (lengths[i - 1] ?? 0) - CLEAR_MM,
            spot: "direction_change",
            reason: `a ${Math.round(deg)}° change of direction`,
          });
        }
        cumulativeTurnDeg = 0;
      }
    }
    if (i > 0 && (isCleanoutPart(elements, p.via) || isCleanoutFitting(p.via))) {
      sinceMm = 0;
      cumulativeTurnDeg = 0;
    }
    let at = pieceSpacingMm - sinceMm;
    if (at < CLEAR_MM && sinceMm >= pieceSpacingMm - 1e-6) at = CLEAR_MM;
    let lastAt = -sinceMm;
    while (at < total) {
      raw.push({ piece: p, fromHeadMm: at, spot: "spacing", reason: `${pieceSpacingFt} ft along the drain since the last cleanout` });
      lastAt = at;
      at += pieceSpacingMm;
    }
    sinceMm = total - lastAt;
  });
  const last = line[line.length - 1];
  if (last) {
    const tailEnd = last.reversed ? "start" : "end";
    const link = last.seg.links[tailEnd];
    if (link && sewerConnectionOf(elements, link.elementId)) raw.push({ piece: last, fromHeadMm: (lengths[line.length - 1] ?? 0) - CLEAR_MM, spot: "sewer_connection", reason: "where the drain meets the sewer connection" });
  }

  const ghosts: CleanoutGhost[] = [];
  const ghostWorldPoints: Array<{ x: number; y: number; z: number }> = [];
  const existing = existingCleanouts(elements, line);
  for (const r of raw) {
    const seg = r.piece.seg;
    const total = len3(sub3(seg.end, seg.start));
    const type = cleanoutInlineType(nominalInOf(seg.size));
    if (!type) {
      notes.push("The starter in-line cleanout isn't in this model's add-ons");
      break;
    }
    const half = halfLength(type.definition);
    const min = model.settings.minStraightMm;
    const cut = straightPiece(elements, seg);
    const headRoom = Math.max(min, r.piece.reversed ? cut.cutEnd : cut.cutStart);
    const tailRoom = Math.max(min, r.piece.reversed ? cut.cutStart : cut.cutEnd);
    const lo = headRoom + half + 1;
    const hi = total - tailRoom - half - 1;
    // Clamp the spot onto the piece so the cleanout fits between its ends.
    const wanted = r.fromHeadMm + (r.spot === "upper_end" ? half : r.spot === "spacing" ? 0 : -half);
    const fromHead = hi < lo ? Math.min(Math.max(wanted, 0), total) : Math.min(Math.max(wanted, lo), hi);
    const atMm = Math.round((r.piece.reversed ? total - fromHead : fromHead) * 1000) / 1000;
    const point = add3(seg.start, scale3(segmentAxis(seg), atMm));
    const worldPoint = { x: point.x, y: point.y, z: levelElevationOf(elements, seg.levelId) + point.z };
    if (isNearExistingCleanout(existing, worldPoint, nearExistingMm)) continue;
    if (hi < lo) {
      notes.push(`The ${feet(total)} ${name(r.piece)} is too short for a cleanout at ${r.reason}; put one on the pipe beside it`);
      continue;
    }
    const minGhostGap = Math.max(CLEANOUT_OVERLAP_CLEARANCE_MM, 2 * half + 2 * min);
    if (ghosts.some((g) => g.segmentId === seg.id && Math.abs(g.atMm - atMm) < minGhostGap)) continue;
    if (ghostWorldPoints.some((gp) => len3(sub3(gp, worldPoint)) < minGhostGap)) continue;
    const u = segmentAxis(seg);
    ghostWorldPoints.push(worldPoint);
    ghosts.push({
      key: `${seg.id}#${ghosts.length + 1}`,
      roomId: seg.id,
      segmentId: seg.id,
      atMm,
      spot: r.spot,
      typeId: type.typeId,
      partType: type.definition,
      levelId: seg.levelId,
      position: { x: Math.round(point.x * 1000) / 1000, y: Math.round(point.y * 1000) / 1000 },
      heightMm: Math.round(point.z * 1000) / 1000,
      rotationDeg: Math.round((Math.atan2(u.y, u.x) * 180) / Math.PI * 1000) / 1000,
      reason: r.reason,
    });
  }
  const total = ghosts.length;
  const worded = ghosts.map((g, i) => ({ ...g, reason: `Cleanout ${i + 1} of ${total}: ${g.reason}` }));
  return {
    ghosts: worded,
    summary: total === 0 ? `No cleanout to add on this drain (${line.length} piece${line.length === 1 ? "" : "s"})` : `${total} cleanout${total === 1 ? "" : "s"} proposed on this drain`,
    passes: total === 0,
    notes,
  };
}

function halfLength(def: PartTypeDefinition): number {
  const w = def.typeValues.width;
  return typeof w === "number" ? w / 2 : 4 * IN;
}

function worldPtOf(elements: Elements, levelId: string, pt: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  return { x: pt.x, y: pt.y, z: levelElevationOf(elements, levelId) + pt.z };
}

function isNearExistingCleanout(
  existing: ReadonlyArray<{ readonly point: { readonly x: number; readonly y: number; readonly z: number } }>,
  worldPoint: { readonly x: number; readonly y: number; readonly z: number },
  nearMm: number,
): boolean {
  for (const e of existing) {
    if (len3(sub3(e.point, worldPoint)) < nearMm) return true;
    const dx = e.point.x - worldPoint.x;
    const dy = e.point.y - worldPoint.y;
    const dz = Math.abs(e.point.z - worldPoint.z);
    if (Math.hypot(dx, dy) < CLEANOUT_OVERLAP_CLEARANCE_MM && dz < 1500) return true;
  }
  return false;
}

/**
 * Local O(line length) discovery of existing cleanouts on or branched off `line`:
 * inline cleanout parts, hosted cleanout fittings (`dwv.cleanout_*`), and floor/wall
 * cleanouts (`FCO`, `WCO`) connected via a short riser stub or junction within 3 hops.
 */
function existingCleanouts(elements: Elements, line: readonly Piece[]): Array<{ point: { x: number; y: number; z: number } }> {
  const out: Array<{ point: { x: number; y: number; z: number } }> = [];
  const lineSegIds = new Set<string>(line.map((p) => p.seg.id));

  const searchBranchForCleanout = (startId: string, anchorWorld: { x: number; y: number; z: number }) => {
    const seen = new Set<string>([startId]);
    const queue: Array<{ id: string; depth: number }> = [{ id: startId, depth: 0 }];
    while (queue.length > 0) {
      const { id, depth } = queue.shift() as { id: string; depth: number };
      const cleanId = id.includes("#") ? id.slice(0, id.indexOf("#")) : id;
      const el = elements[cleanId];
      if (!el) continue;
      if (isCleanoutPart(elements, el) && el.kind === "part") {
        out.push({ point: anchorWorld });
        out.push({ point: worldPtOf(elements, el.levelId, { x: el.position.x, y: el.position.y, z: el.offsetMm }) });
        continue;
      }
      if (isCleanoutFitting(el) && el.kind === "run_fitting") {
        out.push({ point: anchorWorld });
        out.push({ point: worldPtOf(elements, el.levelId, el.position) });
        continue;
      }
      if (depth >= 3) continue;
      for (const nb of runNeighbours(elements, id)) {
        const nbId = nb.includes("#") ? nb.slice(0, nb.indexOf("#")) : nb;
        if (seen.has(nb) || lineSegIds.has(nbId)) continue;
        seen.add(nb);
        queue.push({ id: nb, depth: depth + 1 });
      }
    }
  };

  for (const p of line) {
    for (const end of ["start", "end"] as const) {
      const link = p.seg.links[end];
      if (!link) continue;
      const anchor = worldPtOf(elements, p.seg.levelId, p.seg[end]);
      const el = elements[link.elementId];
      if (isCleanoutPart(elements, el) || isCleanoutFitting(el)) {
        out.push({ point: anchor });
      } else if (el && !lineSegIds.has(el.id)) {
        searchBranchForCleanout(el.kind === "part" ? `${el.id}#${link.port}` : el.id, anchor);
      }
    }
    for (const bId of p.seg.branches ?? []) {
      const fit = elements[bId];
      if (fit?.kind !== "run_fitting") continue;
      const anchor = worldPtOf(elements, fit.levelId, fit.position);
      if (isCleanoutFitting(fit)) {
        out.push({ point: anchor });
      } else {
        searchBranchForCleanout(fit.id, anchor);
      }
    }
  }
  // Also include all cleanout parts and hosted cleanout fittings anywhere in the model so
  // freestanding / floor-mounted cleanouts placed near the drain line are deduplicated too.
  for (const part of elementsOfKind(elements, "part")) {
    if (isCleanoutPart(elements, part)) {
      out.push({ point: worldPtOf(elements, part.levelId, { x: part.position.x, y: part.position.y, z: part.offsetMm }) });
    }
  }
  for (const fit of elementsOfKind(elements, "run_fitting")) {
    if (isCleanoutFitting(fit)) {
      out.push({ point: worldPtOf(elements, fit.levelId, fit.position) });
    }
  }
  return out;
}

export interface CleanoutMissingFinding {
  readonly reason: "stack_base" | "spacing" | "direction_change" | "building_exit";
  readonly elementId: ElementId;
  readonly message: string;
  readonly at: { readonly x: number; readonly y: number; readonly z: number };
  readonly levelId: ElementId;
}

/**
 * Audit a drainage system (`sanitary` or `grease_waste`) for missing required cleanouts
 * per IPC 708 (or project-configured `plumbing_settings.codeRules.cleanouts`):
 *  - Base of vertical drainage stacks (IPC 708.1.5)
 *  - Horizontal developed spacing exceeding configured limit (IPC 708.1, default 100 ft / 50 ft <= 3")
 *  - Cumulative horizontal direction changes > configured max angle (IPC 708.1.4, default 45°)
 *  - Building drain exit / sewer connection (IPC 708.1.2)
 */
export function missingCleanoutFindings(elements: Elements, systemId: ElementId): readonly CleanoutMissingFinding[] {
  const sys = elements[systemId];
  if (sys?.kind !== "mep_system" || (sys.systemKind !== "sanitary" && sys.systemKind !== "grease_waste")) return [];
  const settings = projectPlumbingSettings(elements);
  const rules = resolvePlumbingCodeRulesFromEntry(settings);
  const cr = rules.cleanouts;
  const code = rules.codeBasis;
  const spacingOptions: CleanoutSpacingOptions = { spacingBySize: cr.spacingBySize };
  const nearMm = Math.max(CLEANOUT_OVERLAP_CLEARANCE_MM, cr.existingClearanceFt * FT);
  const stackNearMm = Math.max(nearMm, 5 * FT);
  const exitNearMm = Math.max(nearMm, 10 * FT);

  const sysSegs = elementsOfKind(elements, "run_segment").filter((s) => s.domain === "pipe" && s.systemId === systemId);
  if (sysSegs.length === 0) return [];

  // Collect all cleanouts in the system / model (for system-scope lint this runs once per drainage system).
  const allCleanouts: Array<{ point: { x: number; y: number; z: number } }> = [];
  for (const part of elementsOfKind(elements, "part")) {
    if (!isCleanoutPart(elements, part)) continue;
    allCleanouts.push({ point: worldPtOf(elements, part.levelId, { x: part.position.x, y: part.position.y, z: part.offsetMm }) });
  }
  for (const fit of elementsOfKind(elements, "run_fitting")) {
    if (fit.systemId !== systemId || !isCleanoutFitting(fit)) continue;
    allCleanouts.push({ point: worldPtOf(elements, fit.levelId, fit.position) });
  }

  const findings: CleanoutMissingFinding[] = [];

  // 1. Base of each drainage stack (vertical leg >= 6 ft / 1800 mm turning into horizontal drainage)
  if (cr.requireAtStackBase) {
    const flaggedStacks = new Set<string>();
    for (const seg of sysSegs) {
      if (!upright(seg)) continue;
      const heightMm = Math.abs(seg.end.z - seg.start.z);
      if (heightMm < 6 * FT) continue;
      const zStart = levelElevationOf(elements, seg.levelId) + seg.start.z;
      const zEnd = levelElevationOf(elements, seg.levelId) + seg.end.z;
      const lowEnd: "start" | "end" = zStart <= zEnd ? "start" : "end";
      const lowLink = seg.links[lowEnd];
      // Only treat as a stack base if the lower end turns horizontal or joins another fitting/segment (not a middle stack leg above another vertical stack leg).
      if (lowLink) {
        const linkedEl = elements[lowLink.elementId];
        if (linkedEl?.kind === "run_segment" && upright(linkedEl)) continue;
        if (linkedEl?.kind === "run_fitting" && !linkedEl.host) {
          const other = linkedEl.ports.find((p) => p.id !== lowLink.port)?.link;
          const otherEl = other ? elements[other.elementId] : undefined;
          if (otherEl?.kind === "run_segment" && upright(otherEl)) continue;
        }
      }
      const basePt = seg[lowEnd];
      const baseWorld = worldPtOf(elements, seg.levelId, basePt);
      const baseKey = `${Math.round(baseWorld.x / 100)},${Math.round(baseWorld.y / 100)},${Math.round(baseWorld.z / 100)}`;
      if (flaggedStacks.has(baseKey)) continue;
      if (!isNearExistingCleanout(allCleanouts, baseWorld, stackNearMm)) {
        flaggedStacks.add(baseKey);
        findings.push({
          reason: "stack_base",
          elementId: seg.id,
          levelId: seg.levelId,
          at: basePt,
          message: `Base of drainage stack ${runLabel(elements, seg)} has no cleanout within ${Math.round(stackNearMm / FT)} ft (${code} / IPC 708.1.5)`,
        });
      }
    }
  }

  // 2, 3, 4. Walk each distinct horizontal drainage line for spacing, cumulative >45° turns, and building drain exit.
  const visitedSegs = new Set<string>();
  const horizSegs = sysSegs.filter((s) => !upright(s)).sort((a, b) => a.id.localeCompare(b.id));
  for (const seed of horizSegs) {
    if (visitedSegs.has(seed.id)) continue;
    const line = drainLine(elements, [seed.id]);
    if (line.length === 0) continue;
    for (const p of line) visitedSegs.add(p.seg.id);
    const localExisting = [...allCleanouts, ...existingCleanouts(elements, line)];

    let sinceMm = 0;
    let cumulativeTurnDeg = 0;
    for (let i = 0; i < line.length; i += 1) {
      const p = line[i] as Piece;
      const seg = p.seg;
      const totalMm = len3(sub3(seg.end, seg.start));
      const headEnd: "start" | "end" = p.reversed ? "end" : "start";
      const tailEnd: "start" | "end" = p.reversed ? "start" : "end";
      const headWorld = worldPtOf(elements, seg.levelId, seg[headEnd]);
      const midPt = add3(seg.start, scale3(segmentAxis(seg), totalMm / 2));
      const midWorld = worldPtOf(elements, seg.levelId, midPt);

      if (i > 0 && (isCleanoutPart(elements, p.via) || isCleanoutFitting(p.via))) {
        sinceMm = 0;
        cumulativeTurnDeg = 0;
      }

      // Check direction change between pieces
      if (i > 0 && p.via?.kind === "run_fitting" && p.via.fittingType === "elbow") {
        const deg = p.via.angleDeg ?? 90;
        cumulativeTurnDeg += deg;
        if (cumulativeTurnDeg > cr.maxDirectionChangeDeg + 1e-6) {
          const bendWorld = worldPtOf(elements, p.via.levelId, p.via.position);
          if (!isNearExistingCleanout(localExisting, bendWorld, nearMm)) {
            findings.push({
              reason: "direction_change",
              elementId: p.via.id,
              levelId: p.via.levelId,
              at: p.via.position,
              message: `Horizontal drain change of direction (${Math.round(cumulativeTurnDeg)}° cumulative > ${cr.maxDirectionChangeDeg}° limit) at ${runLabel(elements, seg)} has no cleanout (${code} / IPC 708.1.4)`,
            });
          }
          cumulativeTurnDeg = 0;
        }
      }

      // Check if an existing cleanout sits along this segment (resets spacing & turn counters)
      const hasCleanoutAlongSeg =
        isNearExistingCleanout(localExisting, headWorld, nearMm) ||
        isNearExistingCleanout(localExisting, midWorld, nearMm) ||
        (seg.branches ?? []).some((bId) => {
          const fit = elements[bId];
          return fit?.kind === "run_fitting" && isCleanoutFitting(fit);
        });
      if (hasCleanoutAlongSeg) {
        sinceMm = 0;
        cumulativeTurnDeg = 0;
      }

      const maxSpacingFt = cleanoutSpacingForSizeFt(nominalInOf(seg.size), spacingOptions);
      const maxSpacingMm = maxSpacingFt * FT;
      sinceMm += totalMm;
      if (sinceMm > maxSpacingMm + 1e-3) {
        const tailWorld = worldPtOf(elements, seg.levelId, seg[tailEnd]);
        if (!isNearExistingCleanout(localExisting, tailWorld, nearMm)) {
          findings.push({
            reason: "spacing",
            elementId: seg.id,
            levelId: seg.levelId,
            at: midPt,
            message: `Horizontal drain ${runLabel(elements, seg)} runs ${Math.round((sinceMm / FT) * 10) / 10} ft without a cleanout (max ${maxSpacingFt} ft for ${Math.round(nominalInOf(seg.size) * 100) / 100}" drain; ${code} / IPC 708.1)`,
          });
        }
        sinceMm = 0;
      }

      // Check building drain exit / sewer connection at tail of last piece
      if (cr.requireAtBuildingExit && i === line.length - 1) {
        const tailLink = seg.links[tailEnd];
        if (tailLink && sewerConnectionOf(elements, tailLink.elementId)) {
          const tailWorld = worldPtOf(elements, seg.levelId, seg[tailEnd]);
          if (!isNearExistingCleanout(localExisting, tailWorld, exitNearMm)) {
            findings.push({
              reason: "building_exit",
              elementId: seg.id,
              levelId: seg.levelId,
              at: seg[tailEnd],
              message: `Building drain exit at ${runLabel(elements, seg)} entering sewer connection lacks a cleanout within ${Math.round(exitNearMm / FT)} ft (${code} / IPC 708.1.2)`,
            });
          }
        }
      }
    }
  }

  return findings;
}

/**
 * Approve: the kept ghosts put on their pipes in one edit (one undo step).
 * Cleanouts on the same pipe go in from its far end back, so each cut lands
 * on the piece that still holds its spot. Returns why not, in words.
 */
export function acceptCleanoutsCommand(model: ModelState, ghosts: readonly CleanoutGhost[], options: { readonly idPrefix?: string } = {}): Command | string {
  if (ghosts.length === 0) return "Nothing to place: no proposed cleanout was kept.";
  const ordered = [...ghosts].sort((a, b) => (a.segmentId === b.segmentId ? b.atMm - a.atMm : a.segmentId.localeCompare(b.segmentId)));
  const steps: EditBatchCommand["commands"] = [];
  const prefix = options.idPrefix ?? "co";
  // Each cleanout is planned on the pipe as the ones before it left it (a cut moves the next spot's piece).
  let working = model;
  for (const g of ordered) {
    const pinned = working.elements[g.typeId]?.kind === "part_type";
    const plan = insertPartOnRun(working, { runId: g.segmentId, atMm: g.atMm, partDefinitionId: g.typeId, ...(pinned ? {} : { partType: g.partType }), idPrefix: `${prefix}-${g.segmentId}-${Math.round(g.atMm)}` });
    if (isPackRefusal(plan)) return plan.refused;
    for (const c of plan) {
      const run = executeCommand(working, c);
      if (!run.ok) return run.error.message;
      working = run.model;
      if (c.type === "batch_edits") steps.push(...c.commands);
    }
  }
  return { type: "batch_edits", label: `Place ${ghosts.length} cleanout${ghosts.length === 1 ? "" : "s"} on the drain`, commands: steps };
}

/** Why Propose cleanouts can't run on this selection, in words; null when it is on a level drain. */
export function cleanoutProposalBlocked(model: Pick<ModelState, "elements">, selectedIds: readonly string[]): string | null {
  return drainLine(model.elements, selectedIds).length > 0 ? null : CLEANOUT_PROPOSAL_WORDS.selectDrain;
}

/** Plumbing's cleanout proposer on the generic proposer point; Approve goes through `acceptCleanoutsCommand`, not the generic device placement. */
export const CLEANOUT_PROPOSER: ProposerDef = {
  id: CLEANOUT_PROPOSER_ID,
  label: "Cleanouts",
  hosts: "drain pipes",
  propose: (model, request) => proposeCleanouts(model, request),
  acceptAt: () => null,
};
