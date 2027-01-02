// The shape of a title: its lines, its size, and a canvas with the letters for the painter.
import type { Size } from './geometry'
import { layout } from './titleLines'

/** The title's font. Its narrow width is the one of `.title` in the styles. */
const fontAt = (size: number) => `800 condensed ${size}px "Mona Sans Variable"`
const TIGHT = -0.022
const LINE = 0.9

function setFont(context: CanvasRenderingContext2D, size: number) {
  context.font = fontAt(size)
  // Safari has no `letterSpacing` in a canvas: there the letters are a little further apart.
  if ('letterSpacing' in context) context.letterSpacing = `${size * TIGHT}px`
}

/** Draws the letters of a title, centered, in a canvas of `ratio` pixels for each CSS pixel. */
export async function drawLetters(
  text: string,
  room: number,
  largest: number,
  ratio: number,
): Promise<{ letters: HTMLCanvasElement; size: Size }> {
  await document.fonts.load(fontAt(200))
  const letters = document.createElement('canvas')
  const context = letters.getContext('2d')!
  setFont(context, 200)
  const fit = layout(text, room, largest, (line) => context.measureText(line).width / 200)
  const inkOf = (line: string) => {
    const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right } = context.measureText(line)
    return { left, width: left + right }
  }
  const widest = () => Math.max(...fit.lines.map((line) => inkOf(line).width))
  // What is drawn can be wider than the letters measure, and Firefox rounds the width of each letter: so the size
  // goes down until it really fits.
  let size = Math.floor(fit.size)
  setFont(context, size)
  while (size > 8 && widest() > room - 4) setFont(context, --size)
  const up = context.measureText(fit.lines[0]!).actualBoundingBoxAscent
  const down = context.measureText(fit.lines.at(-1)!).actualBoundingBoxDescent
  const width = Math.ceil(widest() + 4)
  const height = Math.ceil(up + down + size * LINE * (fit.lines.length - 1) + 4)
  // A new size clears the canvas and its settings.
  letters.width = width * ratio
  letters.height = height * ratio
  context.scale(ratio, ratio)
  setFont(context, size)
  for (const [i, line] of fit.lines.entries()) {
    const ink = inkOf(line)
    context.fillText(line, (width - ink.width) / 2 + ink.left, 2 + up + size * LINE * i)
  }
  return { letters, size: { width, height } }
}
