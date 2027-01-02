import { expect, test } from 'bun:test'
import { area } from './area'

/** The squares a path covers, as `column,row`. */
function squares(path: string): string[] {
  const covered: string[] = []
  for (const [, x, y, width, height] of path.matchAll(/M(\d+) (\d+)h(\d+)v(\d+)h-\d+z/g)) {
    for (let column = 0; column < Number(width); column++) {
      for (let row = 0; row < Number(height); row++) {
        covered.push(`${Number(x) + column},${Number(y) + row}`)
      }
    }
  }
  return covered
}
const expected = (start: number, end: number, rows: number) =>
  Array.from(
    { length: end - start },
    (_, i) => `${Math.floor((start + i) / rows)},${(start + i) % rows}`,
  )

test('covers each square of the run once, wherever it starts and ends', () => {
  for (const rows of [1, 2, 3, 5]) {
    for (let start = 0; start < 12; start++) {
      for (let end = start; end < 30; end++) {
        const covered = squares(area(start, end, rows))
        expect(covered.toSorted()).toEqual(expected(start, end, rows).toSorted())
      }
    }
  }
})
