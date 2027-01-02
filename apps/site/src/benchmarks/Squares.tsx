import { useId } from 'react'
import { area } from './area'

interface Props {
  /** How many squares of each color, one run after the other. */
  runs: readonly { count: number; color: string }[]
  /** All the squares there are: the ones after the runs are drawn off. Without it there are no more. */
  total?: number
  rows: number
  /** Columns that fit across: it sets the size of a square, and two drawings with the same one can be compared. */
  columns: number
}
/** Squares that each stand for one thing: a picture, a millisecond. They fill by columns, so the length counts too. */
export function Squares({ runs, total = 0, rows, columns }: Props) {
  const id = useId()
  let drawn = 0
  const areas = runs.map(({ count, color }) => {
    const path = area(drawn, drawn + count, rows)
    drawn += count
    return { path, color }
  })
  return (
    <svg className="squares" viewBox={`0 0 ${columns} ${rows}`} aria-hidden="true">
      <defs>
        <pattern id={`${id}-dot`} width="1" height="1" patternUnits="userSpaceOnUse">
          <rect width="0.82" height="0.82" fill="#fff" />
        </pattern>
        <mask id={id}>
          <rect width={columns} height={rows} fill={`url(#${id}-dot)`} />
        </mask>
      </defs>
      <g mask={`url(#${id})`}>
        {total > drawn && <path d={area(drawn, total, rows)} fill="var(--off)" />}
        {areas.map(({ path, color }, i) => (
          // A run has no name, and its place is what tells it apart.
          <path key={i} className="run" d={path} fill={color} />
        ))}
      </g>
    </svg>
  )
}
