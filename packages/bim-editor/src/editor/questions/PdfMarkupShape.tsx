// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_MARKER_COLOR, type PdfMarkupStyle } from '@permitzip/bim-kernel'
import type { Point } from './pdf-cutsheet'
import { arrowhead, cloudPath, LEADER_TEXT, leaderLayout, leaderLineY, pointsOf, type PdfShape } from './pdf-shape'

const percent = (value: number) => String(100 * value) + '%'

function Arrow({ from, to }: { from: Point; to: Point }) {
  return <>
    <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} vectorEffect="non-scaling-stroke" />
    <path d={arrowhead(from, to)} fill="currentColor" stroke="none" />
  </>
}

/** One mark on the page. `frame` is the size of the overlay's own coordinates. */
export function PdfMarkupShape({ shape, style, note, frame }: { shape: PdfShape; style: PdfMarkupStyle; note: string; frame: Point }) {
  const { region } = shape
  const { left, top, right, bottom } = region
  const points = pointsOf(shape, style)
  const leader = style === 'leader' && points ? leaderLayout(points, note, frame) : null
  const [from, to] = points ?? [{ x: left, y: top }, { x: right, y: bottom }]
  // The page is white in both themes, so the ink is the sheets' redline red, not the theme's.
  return <g className={style === 'highlight' ? 'text-chart-1' : undefined} color={style === 'highlight' ? undefined : DEFAULT_MARKER_COLOR} stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
    <title>{note}</title>
    {leader ? <>
      <line x1={leader.elbow.x} y1={leader.elbow.y} x2={leader.landing.x} y2={leader.landing.y} vectorEffect="non-scaling-stroke" />
      {leader.tips.map((tip, i) => <Arrow key={i} from={leader.elbow} to={tip} />)}
      {/* A white edge, like the page, keeps the words readable over linework. */}
      <text fill="currentColor" stroke="white" strokeWidth="2.5" paintOrder="stroke" fontSize={LEADER_TEXT} fontWeight="600" textAnchor={leader.text.anchor}>
        {leader.text.lines.map((line, i) => <tspan key={i} x={leader.text.x} y={leaderLineY(leader, i)}>{line}</tspan>)}
      </text>
    </> : style === 'arrow' && from && to
      ? <Arrow from={{ x: from.x * frame.x, y: from.y * frame.y }} to={{ x: to.x * frame.x, y: to.y * frame.y }} />
      : style === 'cloud'
        ? <path d={cloudPath(region, frame)} fill="none" vectorEffect="non-scaling-stroke" />
        : <rect x={percent(left)} y={percent(top)} width={percent(right - left)} height={percent(bottom - top)}
          fill="currentColor" fillOpacity={style === 'highlight' ? 0.32 : 0} vectorEffect="non-scaling-stroke" />}
  </g>
}
