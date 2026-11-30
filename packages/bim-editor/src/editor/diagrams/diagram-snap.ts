import type { Vec2 } from '@permitzip/bim-kernel'

export interface DiagramRect {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export interface DiagramAlignmentGuide {
  readonly axis: 'x' | 'y'
  readonly a: Vec2
  readonly b: Vec2
  readonly targetId: string
}

export interface DiagramSnapResult {
  readonly delta: Vec2
  readonly snappedX: boolean
  readonly snappedY: boolean
  readonly guides: readonly DiagramAlignmentGuide[]
}

/** Paper-mm tolerance within which dragging a fixture, drip leg, device, or stack snaps to a neighbor's row/column. */
export const DIAGRAM_ALIGN_SNAP_MM = 3.5

/**
 * Snap a dragged diagram node's paper-space delta to neighboring non-pipe diagram items
 * (center-X vertical column alignment, center-Y horizontal row alignment, or bottom/top edge
 * alignment for fixtures on the same floor row), returning the snapped delta plus subtle
 * guide lines between the dragged item and the neighbor(s) it aligned to.
 */
export function snapDiagramDrag(
  dragged: DiagramRect,
  rawDelta: Vec2,
  siblings: readonly DiagramRect[],
  opts?: { readonly toleranceMm?: number; readonly disabled?: boolean },
): DiagramSnapResult {
  if (opts?.disabled || siblings.length === 0) {
    return { delta: rawDelta, snappedX: false, snappedY: false, guides: [] }
  }
  const tol = opts?.toleranceMm ?? DIAGRAM_ALIGN_SNAP_MM
  const cx = dragged.x + dragged.w / 2 + rawDelta.x
  const cy = dragged.y + dragged.h / 2 + rawDelta.y
  const top = dragged.y + rawDelta.y
  const bot = dragged.y + dragged.h + rawDelta.y

  let bestX: { readonly dist: number; readonly dx: number; readonly lineX: number; readonly target: DiagramRect } | null = null
  let bestY: { readonly dist: number; readonly dy: number; readonly lineY: number; readonly target: DiagramRect } | null = null

  for (const s of siblings) {
    if (s.id === dragged.id) continue
    const scx = s.x + s.w / 2
    const scy = s.y + s.h / 2
    const sTop = s.y
    const sBot = s.y + s.h

    // Vertical column alignment (center X)
    const distX = Math.abs(cx - scx)
    if (distX <= tol && (!bestX || distX < bestX.dist)) {
      bestX = { dist: distX, dx: rawDelta.x + (scx - cx), lineX: scx, target: s }
    }

    // Horizontal row alignment: center Y, bottom edge, or top edge (prefer center Y on ties)
    const yCandidates: ReadonlyArray<{ readonly dist: number; readonly shift: number; readonly lineY: number; readonly priority: number }> = [
      { dist: Math.abs(cy - scy), shift: scy - cy, lineY: scy, priority: 0 },
      { dist: Math.abs(bot - sBot), shift: sBot - bot, lineY: sBot, priority: 1 },
      { dist: Math.abs(top - sTop), shift: sTop - top, lineY: sTop, priority: 2 },
    ]
    for (const yc of yCandidates) {
      if (yc.dist <= tol && (!bestY || yc.dist < bestY.dist - 0.05 || (Math.abs(yc.dist - bestY.dist) <= 0.05 && yc.priority === 0))) {
        bestY = { dist: yc.dist, dy: rawDelta.y + yc.shift, lineY: yc.lineY, target: s }
      }
    }
  }

  const dx = bestX ? bestX.dx : rawDelta.x
  const dy = bestY ? bestY.dy : rawDelta.y
  const snappedCx = dragged.x + dragged.w / 2 + dx
  const snappedCy = dragged.y + dragged.h / 2 + dy
  const guides: DiagramAlignmentGuide[] = []
  if (bestX) {
    const tCy = bestX.target.y + bestX.target.h / 2
    const y0 = Math.min(dragged.y + dy, bestX.target.y, snappedCy, tCy) - 2
    const y1 = Math.max(dragged.y + dragged.h + dy, bestX.target.y + bestX.target.h, snappedCy, tCy) + 2
    guides.push({ axis: 'x', a: { x: bestX.lineX, y: y0 }, b: { x: bestX.lineX, y: y1 }, targetId: bestX.target.id })
  }
  if (bestY) {
    const tCx = bestY.target.x + bestY.target.w / 2
    const x0 = Math.min(dragged.x + dx, bestY.target.x, snappedCx, tCx) - 2
    const x1 = Math.max(dragged.x + dragged.w + dx, bestY.target.x + bestY.target.w, snappedCx, tCx) + 2
    guides.push({ axis: 'y', a: { x: x0, y: bestY.lineY }, b: { x: x1, y: bestY.lineY }, targetId: bestY.target.id })
  }
  return {
    delta: { x: dx, y: dy },
    snappedX: bestX !== null,
    snappedY: bestY !== null,
    guides,
  }
}
