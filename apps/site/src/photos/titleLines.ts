// How a title breaks into lines, which decides how large its letters can be.

/** Where a title can break: at its spaces, and in a name of code before each capital and after each underscore. */
const pieces = (text: string) =>
  text.includes(' ') ? text.split(' ') : text.split(/(?<=_)|(?<=[a-z\d])(?=[A-Z])/)

/** The pieces in `count` lines, with the longest line as short as it can be. */
function split(parts: string[], count: number, glue: string, width: (line: string) => number) {
  let best: string[] = []
  let shortest = Infinity
  const place = (from: number, left: number, lines: string[]) => {
    if (left === 1) {
      const all = [...lines, parts.slice(from).join(glue)]
      const longest = Math.max(...all.map(width))
      if (longest < shortest) [shortest, best] = [longest, all]
      return
    }
    for (let to = from + 1; to <= parts.length - left + 1; to++) {
      place(to, left - 1, [...lines, parts.slice(from, to).join(glue)])
    }
  }
  place(0, count, [])
  return best
}

/** The lines of a title and the size that makes them fit in `room`, at most `largest` pixels. */
export function layout(
  text: string,
  room: number,
  largest: number,
  /** The width of a line at one pixel. */
  width: (line: string) => number,
): { lines: string[]; size: number } {
  const glue = text.includes(' ') ? ' ' : ''
  const parts = pieces(text)
  const sizeOf = (lines: string[]) => Math.min(largest, room / Math.max(...lines.map(width)))
  let best = { lines: [text], size: sizeOf([text]) }
  // Another line only when the title would be small without it.
  for (let count = 2; count <= Math.min(3, parts.length) && best.size < largest / 2; count++) {
    const lines = split(parts, count, glue, width)
    const size = sizeOf(lines)
    if (size > best.size) best = { lines, size }
  }
  return best
}
