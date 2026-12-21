import { type BimElement, type Command, type ModelState, type Vec2 } from '@permitzip/bim-kernel'

/**
 * Plan snapping and drop rules for dragging one end of a straight beam.
 * A snap is geometric coincidence only: it picks a point on the plan and
 * nothing more. No connection, support or load path is recorded.
 */

export type BeamEnd = 'start' | 'end'
export type BeamSnapKind = 'column' | 'beam_end' | 'crossing' | 'grid_crossing' | 'beam_line' | 'free'

export interface BeamSnap {
  readonly point: Vec2
  readonly kind: BeamSnapKind
  readonly label: string
}

export interface BeamLine {
  readonly id: string
  readonly start: Vec2
  readonly end: Vec2
}

type Elements = Readonly<Record<string, BimElement>>

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y)

/** The level a column stands on: its placement's, else the level its partition names. */
function levelOf(el: BimElement, elements: Elements): string {
  const p = 'placement' in el ? el.placement : undefined
  if (p && typeof p === 'object' && 'levelId' in p && typeof p.levelId === 'string') return p.levelId
  const name = el.partition?.level
  if (name === undefined) return ''
  return Object.values(elements).find((l) => l.kind === 'level' && l.name === name)?.id ?? ''
}

/** The straight beam's line on `levelId`, from its stored placement; null for any other kind, level or placement (a path, a legacy beam without one). */
export function beamLine(elements: Elements, id: string | undefined, levelId: string | null): BeamLine | null {
  const el = id ? elements[id] : undefined
  if (!el || el.kind !== 'beam' || !levelId) return null
  const p = el.placement
  if (!p || p.kind !== 'line' || p.levelId !== levelId) return null
  if (p.start.x === p.end.x && p.start.y === p.end.y) return null
  return { id: el.id, start: p.start, end: p.end }
}

/** Where the lines `a` and `b` cross, inside both runs; null when parallel or apart. */
export function crossingOf(a: BeamLine | { readonly start: Vec2; readonly end: Vec2 }, b: { readonly start: Vec2; readonly end: Vec2 }): Vec2 | null {
  const r = { x: a.end.x - a.start.x, y: a.end.y - a.start.y }
  const s = { x: b.end.x - b.start.x, y: b.end.y - b.start.y }
  const den = r.x * s.y - r.y * s.x
  if (Math.abs(den) < 1e-9) return null
  const qp = { x: b.start.x - a.start.x, y: b.start.y - a.start.y }
  const t = (qp.x * s.y - qp.y * s.x) / den
  const u = (qp.x * r.y - qp.y * r.x) / den
  if (t < 0 || t > 1 || u < 0 || u > 1) return null
  return { x: a.start.x + t * r.x, y: a.start.y + t * r.y }
}

function closestOnRun(line: { readonly start: Vec2; readonly end: Vec2 }, p: Vec2): Vec2 {
  const d = { x: line.end.x - line.start.x, y: line.end.y - line.start.y }
  const len2 = d.x * d.x + d.y * d.y
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - line.start.x) * d.x + (p.y - line.start.y) * d.y) / len2))
  return { x: line.start.x + t * d.x, y: line.start.y + t * d.y }
}

/** The other beams on the level that are straight (the dragged one is left out). */
function otherBeams(elements: Elements, levelId: string, ignoreId: string): BeamLine[] {
  const out: BeamLine[] = []
  for (const el of Object.values(elements)) {
    if (el.kind !== 'beam' || el.id === ignoreId) continue
    const p = el.placement
    if (!p || p.kind !== 'line' || p.levelId !== levelId) continue
    out.push({ id: el.id, start: p.start, end: p.end })
  }
  return out
}

const round = (p: Vec2): Vec2 => ({ x: Math.round(p.x), y: Math.round(p.y) })

/**
 * The point a beam end snaps to near `raw`, within `toleranceMm` (the caller
 * converts a screen-pixel reach to model mm, so it holds at any zoom). Best
 * first: a column's centre, another beam's end, where two beams or two grid
 * lines cross, along another beam's line. None in reach: `raw`, free.
 */
export function snapBeamEnd(input: { readonly model: ModelState; readonly levelId: string; readonly beamId: string; readonly raw: Vec2; readonly toleranceMm: number }): BeamSnap {
  const { model, levelId, beamId, raw, toleranceMm } = input
  const els = model.elements
  const beams = otherBeams(els, levelId, beamId)
  const pick = (cands: readonly BeamSnap[]): BeamSnap | null => {
    let best: BeamSnap | null = null
    let bestD = toleranceMm
    for (const c of cands) {
      const d = dist(c.point, raw)
      if (d <= bestD) {
        best = c
        bestD = d
      }
    }
    return best
  }

  const columns: BeamSnap[] = []
  const grids: { readonly start: Vec2; readonly end: Vec2 }[] = []
  for (const el of Object.values(els)) {
    if (el.kind === 'column' && levelOf(el, els) === levelId) columns.push({ point: round(el.position), kind: 'column', label: 'Column centre' })
    else if (el.kind === 'grid') grids.push({ start: el.start, end: el.end })
  }
  const hit =
    pick(columns) ??
    pick(beams.flatMap((b): BeamSnap[] => [{ point: b.start, kind: 'beam_end', label: 'Beam end' }, { point: b.end, kind: 'beam_end', label: 'Beam end' }]))
  if (hit) return hit

  const crossings: BeamSnap[] = []
  for (let i = 0; i < beams.length; i++) {
    for (let j = i + 1; j < beams.length; j++) {
      const x = crossingOf(beams[i]!, beams[j]!)
      if (x) crossings.push({ point: round(x), kind: 'crossing', label: 'Where two beams cross' })
    }
  }
  const gridCrossings: BeamSnap[] = []
  for (let i = 0; i < grids.length; i++) {
    for (let j = i + 1; j < grids.length; j++) {
      const x = crossingOf(grids[i]!, grids[j]!)
      if (x) gridCrossings.push({ point: round(x), kind: 'grid_crossing', label: 'Grid intersection' })
    }
  }
  const crossed = pick(crossings) ?? pick(gridCrossings)
  if (crossed) return crossed

  const along = pick(beams.map((b): BeamSnap => ({ point: round(closestOnRun(b, raw)), kind: 'beam_line', label: 'Along a beam' })))
  return along ?? { point: round(raw), kind: 'free', label: 'Free' }
}

/** The command a drop makes (the beam's own placement with that one end moved), or why there is none, in words. */
export function beamEndDropCommand(elements: Elements, beamId: string, end: BeamEnd, to: Vec2): Command | string {
  const el = elements[beamId]
  const p = el?.kind === 'beam' ? el.placement : undefined
  if (!el || el.kind !== 'beam' || !p || p.kind !== 'line') return 'Only a straight beam can have an end dragged.'
  const from = end === 'start' ? p.start : p.end
  const fixed = end === 'start' ? p.end : p.start
  if (from.x === to.x && from.y === to.y) return 'The end is where it was; nothing moved.'
  if (fixed.x === to.x && fixed.y === to.y) return 'That would leave the beam with no length; drag the end somewhere else.'
  return { type: 'set_element_placement', elementId: beamId, placement: { ...p, [end]: { x: to.x, y: to.y } } } as Command
}
