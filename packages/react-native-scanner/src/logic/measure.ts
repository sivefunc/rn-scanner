// Quality measurements of a quad against the part of the image the user sees, in TypeScript: for the
// results of `detectImage`, which always measures against the whole image, and for camera results,
// which the detector measures against its one visible region (`setVisibleRegion`) while each scanner
// that shares it has its own.

import type { QuadMetrics, Quad, Rect } from '../types'

/**
 * Distance from a border of the visible part, as a fraction of its width or height, within which
 * a corner counts as touching the edge. The native detector's value (`kEdgeMargin`).
 */
export const EDGE_MARGIN = 0.02

/**
 * `measureQuad` of the C++ core: `coverage` of `quad` against `region`, its angle deviation and
 * whether a corner touches (or is outside) the border of `region`.
 *
 * @param quad   Corners TL, TR, BR, BL, normalized in the upright image.
 * @param aspect Image width divided by height; angles are measured with x scaled by it.
 * @param region The visible part of the image, normalized (see `visibleRegion`).
 */
export function measureQuadIn(quad: Quad, aspect: number, region: Rect): QuadMetrics {
  // In coordinates normalized to the region, whose aspect is the image's times w / h, so that
  // x * aspect stays proportional to pixels and the angles are the image's.
  const a = (aspect * region.w) / region.h
  const p = quad.map((q) => ({
    x: ((q.x - region.x) / region.w) * a,
    y: (q.y - region.y) / region.h,
  }))
  const at = (i: number) => p[(i + 4) % 4] as { x: number; y: number }
  let area = 0
  let maxAngleDevDeg = 0
  for (let i = 0; i < 4; i++) {
    area += at(i).x * at(i + 1).y - at(i + 1).x * at(i).y
    const u = { x: at(i - 1).x - at(i).x, y: at(i - 1).y - at(i).y }
    const v = { x: at(i + 1).x - at(i).x, y: at(i + 1).y - at(i).y }
    const deg = (Math.atan2(Math.abs(u.x * v.y - u.y * v.x), u.x * v.x + u.y * v.y) * 180) / Math.PI
    maxAngleDevDeg = Math.max(maxAngleDevDeg, Math.abs(deg - 90))
  }
  const touchesEdge = quad.some((q) => {
    const x = (q.x - region.x) / region.w
    const y = (q.y - region.y) / region.h
    return x <= EDGE_MARGIN || x >= 1 - EDGE_MARGIN || y <= EDGE_MARGIN || y >= 1 - EDGE_MARGIN
  })
  return { coverage: Math.abs(area) / 2 / a, maxAngleDevDeg, touchesEdge }
}
