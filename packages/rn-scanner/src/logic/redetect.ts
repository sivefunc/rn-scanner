// Finding the page again on the captured photo: where to look, and what to fall back to.

import type { Quad, Rect } from '../types'

/**
 * How the page is found again on the photo. `around-live`: on the part of the photo around the
 * quad seen live (a page that is small in a large photo is found more reliably at that zoom),
 * then on the whole photo. `whole-photo`: on the whole photo. `off`: not at all. In every case
 * the live quad is the last resort.
 */
export type RedetectMode = 'around-live' | 'whole-photo' | 'off'

/**
 * What produced `Page.quad`: a detection around the live quad, one on the whole photo, the live
 * quad itself (mapped to the photo), or nothing (`none`: the whole photo, nothing was found).
 */
export type QuadSource = 'around-live' | 'whole-photo' | 'live' | 'none'

/**
 * Default margin of `around-live`: 20 % of the live quad's box per side. Calibrated on SmartDoc
 * 2015 with the default model: tools/benchmark/results/calibration.json, `redetectMargin`.
 */
export const DEFAULT_REDETECT_MARGIN = 0.2

const WHOLE: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** `quad` with every corner moved inside the image (0..1 on both axes). */
function clampQuad(quad: Quad): Quad {
  return quad.map((p) => ({ x: clamp01(p.x), y: clamp01(p.y) })) as unknown as Quad
}

/**
 * The part of the photo to search around a quad: the quad's bounding box grown by `margin` times
 * its width (left and right) and its height (top and bottom), clamped to the photo. Normalized
 * 0..1 in the photo, like the quad. A negative margin counts as 0.
 */
export function cropAround(quad: Quad, margin: number): Rect {
  const xs = quad.map((p) => p.x)
  const ys = quad.map((p) => p.y)
  const x0 = Math.min(...xs)
  const y0 = Math.min(...ys)
  const w = Math.max(...xs) - x0
  const h = Math.max(...ys) - y0
  const m = Math.max(0, margin)
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  const left = clamp(x0 - m * w)
  const top = clamp(y0 - m * h)
  return { x: left, y: top, w: clamp(x0 + w + m * w) - left, h: clamp(y0 + h + m * h) - top }
}

/**
 * Finds the page quad by the fallback chain of `mode`: `around-live` searches `cropAround(live,
 * margin)` and then the whole photo, `whole-photo` the whole photo, `off` nothing; then the live
 * quad, then the whole photo. `detect(crop)` runs the detector on the photo (the whole of it
 * without `crop`) and resolves to the quad it found, or null. Searches around the live quad only
 * when there is one. All quads are normalized in the photo and clamped to it, so `Page.quad` is
 * the crop that is saved: a corner can fall just outside in a live quad (mapped from a frame of
 * another aspect ratio) and in a detected one (a letterbox model's peak in the border).
 *
 * @throws (rejects) with the error of `detect` when it failed and nothing else gives a quad: the
 *   whole photo would look like a page that was not found.
 */
export async function findPageQuad(
  mode: RedetectMode,
  margin: number,
  live: Quad | null,
  detect: (crop?: Rect) => Promise<Quad | null>,
): Promise<{ quad: Quad; source: QuadSource }> {
  let error: unknown
  const search = async (crop?: Rect) => {
    try {
      const quad = await detect(crop)
      return quad && clampQuad(quad)
    } catch (e) {
      error ??= e
      return null
    }
  }
  if (mode === 'around-live' && live) {
    const quad = await search(cropAround(live, margin))
    if (quad) return { quad, source: 'around-live' }
  }
  if (mode !== 'off') {
    const quad = await search()
    if (quad) return { quad, source: 'whole-photo' }
  }
  if (live) return { quad: clampQuad(live), source: 'live' }
  if (error !== undefined) throw error
  return { quad: WHOLE, source: 'none' }
}
