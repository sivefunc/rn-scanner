// Two procedural datasets built from the synthetic scenes with the page's geometry fixed
// (`Placement` in synthetic.ts): `sizes`, the same scenes with the page at six sizes, and `cut`,
// pages partly outside the frame. Each seed keeps its background, paper, light and camera at every
// placement (see `drawScene`), so within a dataset only the page's size or position changes.
// Deterministic, no photographs.

import { clipConvex, polygonArea, type Quad4 } from './metrics'
import {
  drawScene,
  HEIGHT,
  type Placement,
  renderScene,
  type SceneParams,
  WIDTH,
} from './synthetic'

/** Page sizes of the `sizes` dataset: area of the page over the frame's area. */
export const SIZES = [0.2, 0.35, 0.5, 0.6, 0.7, 0.8] as const

/** Page sizes of the `cut` dataset. */
const CUT_SIZES = [0.2, 0.35, 0.5] as const

/** Shares of the page's width or height beyond the frame in the `cut` dataset. */
export const CUT_SHARES = [0.15, 0.3] as const

/** Seeds of the `sizes` dataset: 0..59 upright, 60..79 tilted. */
const SIZES_SEEDS = { upright: { first: 0, count: 60 }, tilted: { first: 60, count: 20 } }

/** Seeds of the `cut` dataset; the cut side is `CUT_SIDES[seed % 4]`. */
const CUT_SEEDS = { first: 80, count: 20 } as const

const CUT_SIDES = ['left', 'top', 'right', 'bottom'] as const

/**
 * How the page is posed in the `sizes` dataset. `upright`: turned 3 degrees (seeds 0..29) or 183
 * degrees (30..59), so upside down for half of them, and tilted 5 degrees; `tilted`: turned 3
 * degrees and tilted 20 degrees about an axis drawn from the seed.
 */
export type Pose = 'upright' | 'tilted'

/** One frame of `sizes` or `cut`. */
export interface SweepFrame {
  /** `sizes/<pose>/<size>/<seed>` or `cut/<share>/<size>/<seed>`. */
  readonly id: string
  /** The group the summary reports it in: `<pose> <size>` or `<share> <size>`. */
  readonly group: string
  readonly seed: number
  readonly placement: Placement
  /** The whole page in pixels, TL, TR, BR, BL of the page itself; part of it may be outside. */
  readonly quad: Quad4
  readonly params: SceneParams
}

/** The upright or tilted placement of `seed` at `size`. */
function posed(seed: number, pose: Pose, size: number): Placement {
  if (pose === 'tilted') return { coverage: size, rotationDeg: 3, tiltDeg: 20 }
  const upsideDown = seed - SIZES_SEEDS.upright.first >= SIZES_SEEDS.upright.count / 2
  return { coverage: size, rotationDeg: upsideDown ? 183 : 3, tiltDeg: 5 }
}

/** A frame for every seed and placement whose page fits; a page that does not fit is left out. */
function frames(
  entries: { id: string; group: string; seed: number; placement: Placement }[],
): SweepFrame[] {
  return entries.flatMap((e) => {
    const { quad, params } = drawScene(e.seed, 'page', e.placement)
    return quad ? [{ ...e, quad, params }] : []
  })
}

const seq = (first: number, count: number) => Array.from({ length: count }, (_, i) => first + i)

/**
 * The `sizes` dataset: every seed at every size of `SIZES`. A page too wide or tall for the frame
 * at a size (a 3:1 receipt from 0.5 up) is left out at that size, so the larger sizes have fewer
 * frames.
 */
export function sizesFrames(): SweepFrame[] {
  const entries = (['upright', 'tilted'] as const).flatMap((pose) =>
    seq(SIZES_SEEDS[pose].first, SIZES_SEEDS[pose].count).flatMap((seed) =>
      SIZES.map((size) => ({
        id: `sizes/${pose}/${size}/${String(seed).padStart(4, '0')}`,
        group: `${pose} ${size}`,
        seed,
        placement: posed(seed, pose, size),
      })),
    ),
  )
  return frames(entries)
}

/**
 * The `cut` dataset: every seed at every size of `CUT_SIZES` and share of `CUT_SHARES`, upright
 * (turned 3 degrees, tilted 5), cut by one side of the frame. A page too wide or tall for the
 * frame (a 3:1 receipt at 0.5) is left out, which leaves 114 frames.
 */
export function cutFrames(): SweepFrame[] {
  const entries = CUT_SHARES.flatMap((share) =>
    seq(CUT_SEEDS.first, CUT_SEEDS.count).flatMap((seed) =>
      CUT_SIZES.map((size) => ({
        id: `cut/${share}/${size}/${String(seed).padStart(4, '0')}`,
        group: `${share} ${size}`,
        seed,
        placement: {
          coverage: size,
          rotationDeg: 3,
          tiltDeg: 5,
          cut: { side: CUT_SIDES[seed % 4] as (typeof CUT_SIDES)[number], share },
        },
      })),
    ),
  )
  return frames(entries)
}

/** The frame's pixels. */
export const renderSweepFrame = (f: SweepFrame) => renderScene(f.seed, 'page', f.placement).pixels

/** Share of the page's area inside the frame, 0..1: 1 for a page wholly in view. */
export function visibleShare(quad: Quad4): number {
  const frame = [
    { x: 0, y: 0 },
    { x: WIDTH, y: 0 },
    { x: WIDTH, y: HEIGHT },
    { x: 0, y: HEIGHT },
  ]
  return polygonArea(clipConvex(quad, frame)) / polygonArea(quad)
}
