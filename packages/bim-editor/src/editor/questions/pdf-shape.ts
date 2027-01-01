// SPDX-License-Identifier: Apache-2.0
import {
  PDF_MARKUP_MAX_POINTS, pdfMarkupHasPoints, pdfPointsRegion, revisionCloud, wrapTextToWidth, type PdfMarkup, type PdfMarkupStyle,
} from '@permitzip/bim-kernel'
import { regionOf, type Point, type Region } from './pdf-cutsheet'

/**
 * What a person drew, in page fractions. Points stay with the shape while a box
 * or cloud is chosen, so going back to Arrow or Leader restores the drawn one.
 */
export interface PdfShape {
  readonly region: Region
  readonly points?: readonly Point[]
}

/** Marks are laid out with the page's long side at 600 units, so text and scallops read the same on a letter page and a D sheet. */
const LONG_SIDE = 600
export const LEADER_TEXT = 8
const LINE_HEIGHT = LEADER_TEXT * 1.25
const SHOULDER = 10
const TEXT_GAP = 3
/** A click places the text this far from the arrowhead, toward the middle of the page. */
const LANDING = { x: 48, y: 32 }

export function pageFrame(size: Point): Point {
  const scale = LONG_SIDE / Math.max(size.x, size.y)
  return { x: size.x * scale, y: size.y * scale }
}

export const shapeOf = (mark: PdfMarkup): PdfShape =>
  ({ region: mark.evidence.locator.region, ...(mark.points ? { points: mark.points } : {}) })

const pointed = (points: readonly Point[]): PdfShape => ({ region: pdfPointsRegion(points), points })

/** The points a style is drawn and saved with. An arrow from a plain box runs from its top left, as it always has. */
export function pointsOf({ region, points }: PdfShape, style: PdfMarkupStyle): readonly Point[] | undefined {
  if (style === 'arrow') return points?.slice(0, 2)
  if (style === 'leader') return points ?? [{ x: region.left, y: region.top }, { x: region.right, y: region.bottom }]
  return undefined
}

const clamp = (value: number) => Math.min(1, Math.max(0, value))

/** Shift keeps a box square and an arrow on the nearest 45 degrees, measured on the page. */
function constrained(style: PdfMarkupStyle, start: Point, end: Point, frame: Point): Point {
  const dx = (end.x - start.x) * frame.x, dy = (end.y - start.y) * frame.y
  let x: number, y: number
  if (pdfMarkupHasPoints(style)) {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
    const along = dx * Math.cos(angle) + dy * Math.sin(angle)
    x = along * Math.cos(angle)
    y = along * Math.sin(angle)
  } else {
    const side = Math.max(Math.abs(dx), Math.abs(dy))
    // A straight drag has no sign on one axis. Extend that side toward the page centre.
    x = side * (Math.sign(dx) || (start.x < 0.5 ? 1 : -1))
    y = side * (Math.sign(dy) || (start.y < 0.5 ? 1 : -1))
  }
  // Shorten both together at the page edge, so the shape keeps its angle.
  const room = (delta: number, from: number, length: number) =>
    Math.abs(delta) < 1e-9 ? 1 : Math.min(1, (delta > 0 ? (1 - from) * length : from * length) / Math.abs(delta))
  const fit = Math.min(room(x, start.x, frame.x), room(y, start.y, frame.y))
  return { x: clamp(start.x + (x * fit) / frame.x), y: clamp(start.y + (y * fit) / frame.y) }
}

/** The shape from one press and release. A leader is pulled from what it points at to its text. */
export function drawShape(style: PdfMarkupStyle, start: Point, end: Point, frame: Point, { click = false, shift = false } = {}): PdfShape | null {
  if (style === 'leader') {
    const text = click ? {
      x: clamp(start.x + (start.x < 0.5 ? LANDING.x : -LANDING.x) / frame.x),
      y: clamp(start.y + (start.y < 0.5 ? LANDING.y : -LANDING.y) / frame.y),
    } : end
    return text.x === start.x && text.y === start.y ? null : pointed([text, start])
  }
  if (click) return null
  const to = shift ? constrained(style, start, end, frame) : end
  if (style === 'arrow') return to.x === start.x && to.y === start.y ? null : pointed([start, to])
  const region = regionOf(start, to)
  return region && { region }
}

/** Another arrowhead from the same text. Null when the leader is full or already points there. */
export function addArrowhead(shape: PdfShape, at: Point): PdfShape | null {
  const points = pointsOf(shape, 'leader')
  if (!points || points.length >= PDF_MARKUP_MAX_POINTS || points.some(p => p.x === at.x && p.y === at.y)) return null
  return pointed([...points, at])
}

const at = (p: Point) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`

/** One closed outline of the kernel's revision cloud, with smaller scallops around a small detail. */
export function cloudPath(region: Region, frame: Point): string {
  const width = (region.right - region.left) * frame.x, height = (region.bottom - region.top) * frame.y
  const scale = Math.min(1.2, Math.max(0.2, Math.min(width, height) / 24))
  const arcs = revisionCloud(
    { x: (region.left * frame.x) / scale, y: (region.top * frame.y) / scale },
    { x: (region.right * frame.x) / scale, y: (region.bottom * frame.y) / scale },
  )
  return arcs.map(([from, to], i) => `${i ? '' : `M${at({ x: from.x * scale, y: from.y * scale })}`}L${at({ x: to.x * scale, y: to.y * scale })}`).join('') + 'Z'
}

export interface LeaderLayout {
  readonly elbow: Point
  readonly landing: Point
  readonly tips: readonly Point[]
  readonly text: { readonly x: number; readonly y: number; readonly anchor: 'start' | 'end'; readonly lines: readonly string[] }
}

/** Prefer the side away from the first tip. Turn inward near a page edge. */
export function leaderLayout(points: readonly Point[], note: string, frame: Point): LeaderLayout | null {
  const [elbow, ...tips] = points.map(p => ({ x: p.x * frame.x, y: p.y * frame.y }))
  const first = tips[0]
  if (!elbow || !first) return null
  const leftRoom = elbow.x, rightRoom = frame.x - elbow.x
  const preferRight = elbow.x >= first.x
  const preferredRoom = preferRight ? rightRoom : leftRoom
  const right = preferredRoom >= SHOULDER + 2 * TEXT_GAP + 90 ? preferRight : rightRoom >= leftRoom
  const space = right ? rightRoom : leftRoom
  const shoulder = Math.min(SHOULDER, space / 3)
  const gap = Math.min(TEXT_GAP, space / 6)
  const landing = { x: elbow.x + (right ? shoulder : -shoulder), y: elbow.y }
  const x = landing.x + (right ? gap : -gap)
  const room = Math.min(220, space - shoulder - 2 * gap)
  const lines = note.trim() ? note.trim().split('\n').flatMap(line => wrapTextToWidth(line, room, LEADER_TEXT, true)) : []
  const lastStart = frame.y - TEXT_GAP - Math.max(0, lines.length - 1) * LINE_HEIGHT
  const y = Math.max(LEADER_TEXT, Math.min(lastStart, landing.y + LEADER_TEXT * 0.35))
  return { elbow, landing, tips, text: { x, y, anchor: right ? 'start' : 'end', lines } }
}

export const leaderLineY = (layout: LeaderLayout, index: number) => layout.text.y + index * LINE_HEIGHT

/** A solid arrowhead at `to`, shorter on a short line. */
export function arrowhead(from: Point, to: Point): string {
  const dx = to.x - from.x, dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (!length) return ''
  const head = Math.min(9, length * 0.45) / length
  const wing = (side: number) => at({ x: to.x - head * (dx + side * 0.36 * dy), y: to.y - head * (dy - side * 0.36 * dx) })
  return `M${at(to)}L${wing(1)}L${wing(-1)}Z`
}
