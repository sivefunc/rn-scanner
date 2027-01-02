/**
 * The path that covers squares `start` to `end` (not included) of a grid that fills by columns, from the top down. One
 * square is 1 by 1. Up to three rectangles: what is left of the first column, the whole ones, and the last one.
 */
export function area(start: number, end: number, rows: number): string {
  const rectangles: string[] = []
  let at = start
  while (at < end) {
    const column = Math.floor(at / rows)
    const row = at % rows
    const whole = row === 0 ? Math.floor((end - at) / rows) : 0
    const width = Math.max(1, whole)
    const height = whole > 0 ? rows : Math.min(rows - row, end - at)
    rectangles.push(`M${column} ${row}h${width}v${height}h${-width}z`)
    at += width * height
  }
  return rectangles.join('')
}
