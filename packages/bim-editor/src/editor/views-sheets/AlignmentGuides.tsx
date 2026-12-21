import { type AlignmentGrid } from '@permitzip/bim-kernel'

/** Editor-only overlay. Neither markups nor printable drawing primitives own these lines. */
export function AlignmentGuides({ grid }: { grid: AlignmentGrid | null }) {
  if (!grid) return null
  const { columns, rows, columnCenters, rowCenters } = grid
  return (
    <g data-testid="alignment-guides" aria-hidden="true" className="pointer-events-none text-primary print:hidden" stroke="currentColor" opacity={0.7}>
      {[...columns, ...columnCenters].map((x, i) => (
        <line key={'x' + i} x1={x} x2={x} y1={rows[0]} y2={rows.at(-1)} vectorEffect="non-scaling-stroke" strokeDasharray={i < columns.length ? '7 4' : '2 4'} />
      ))}
      {[...rows, ...rowCenters].map((y, i) => (
        <line key={'y' + i} y1={y} y2={y} x1={columns[0]} x2={columns.at(-1)} vectorEffect="non-scaling-stroke" strokeDasharray={i < rows.length ? '7 4' : '2 4'} />
      ))}
    </g>
  )
}
