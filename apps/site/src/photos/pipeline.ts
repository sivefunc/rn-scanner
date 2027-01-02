// The letter on the desk going through the library's steps. What it shows is real: the heatmaps and the corners are
// what the default model answered for that photo (scripts/answers.ts).
import { cornersOf, type Quad } from './catalog'
import { around, clamp, ease, mix, moveQuad, quadToCanvas, rectangle, type Size } from './geometry'
import type { Scene } from './painter'

/** The steps, and the number of each one for `pipelineAt`. */
export const STEP = { frame: 0, preprocess: 1, model: 2, decode: 3, page: 4 } as const

interface Moment {
  scene: Scene
  /** The outline of the page, in CSS pixels, how much of it is drawn and how strong. */
  line?: { quad: Quad; drawn: number; alpha: number }
}

/** The picture at a step, or between two: 2.5 is half way from the model's heatmaps to the corners. */
export function pipelineAt(
  step: number,
  photo: Size,
  canvas: Size,
  tones: readonly string[],
): Moment {
  const { width, height } = canvas
  const at = Math.min(3, Math.floor(step))
  const t = step - at
  const smooth = ease(clamp(t))
  // The model sees 256 squares across.
  const grid = Math.max(1, Math.round(width / 256))
  const corners = cornersOf('letter')
  const crop = around(photo, canvas, corners, [0.09, 0.12, 0.91, 0.88])
  const found = quadToCanvas(corners, crop, canvas)
  const scene: Scene = { photo: 'letter', tones, crop }
  if (at === STEP.frame) {
    const cell = Math.round(mix(1, grid, clamp(t * 1.6 - 0.5)))
    return { scene: { ...scene, color: 1 - clamp(t * 1.15), cell } }
  }
  if (at === STEP.preprocess) {
    return { scene: { ...scene, cell: Math.round(mix(grid, grid * 2, smooth)), heat: smooth } }
  }
  if (at === STEP.model) {
    const cell = Math.round(mix(grid * 2, 1, smooth))
    const line = { quad: found, drawn: clamp(t * 1.4 - 0.2), alpha: 1 }
    return { scene: { ...scene, cell, heat: mix(1, 0.55, smooth) }, line }
  }
  const pageHeight = Math.min(height * 0.78, width * 0.62)
  const pageWidth = pageHeight * 0.77
  const left = (width - pageWidth) / 2
  const straight = rectangle(left, height * 0.52 - pageHeight / 2, pageWidth, pageHeight)
  const to = moveQuad(found, straight, ease(clamp(t * 1.9 - 0.9)))
  return {
    scene: {
      ...scene,
      heat: 0.55 * (1 - clamp(t)),
      fade: 0.55 * smooth,
      page: { to, reveal: clamp(t * 2) },
    },
    line: { quad: to, drawn: 1, alpha: 1 - clamp(t * 3 - 2) },
  }
}
