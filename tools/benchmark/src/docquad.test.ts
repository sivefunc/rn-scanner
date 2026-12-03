// MakeACopy DocQuad (packages/models/makeacopy-docquad), converted from NCNN by its
// scripts/convert: the converted model, its letterbox manifest and the heatmap decoder together
// give the page's corners in the right place and order. A wrong pixel-centre convention, a missing
// Sigmoid or swapped channels in the converter would still give a quad, only a wrong one. Needs
// `bun run wasm:build` and the model file (`bun run model:fetch packages/models/makeacopy-docquad`);
// skipped without them, unless REQUIRE_MODEL is set (as in CI).

import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Pt, Quad4 } from './metrics'
import { createBenchPipeline } from './pipeline'
import { HEIGHT, renderScene, WIDTH } from './synthetic'

const pkg = fileURLToPath(new URL('../../../packages/models/makeacopy-docquad/', import.meta.url))
const manifest = JSON.parse(readFileSync(join(pkg, 'manifest.json'), 'utf8')) as { file: string }
const wasmPath = fileURLToPath(
  new URL('../../../packages/rn-scanner/wasm/core.wasm', import.meta.url),
)
const missing = [
  existsSync(wasmPath) ? null : 'core.wasm (run `bun run wasm:build`)',
  existsSync(join(pkg, manifest.file))
    ? null
    : `${manifest.file} (run \`bun run model:fetch packages/models/makeacopy-docquad\`)`,
].filter((m) => m !== null)
if (missing.length > 0 && process.env.REQUIRE_MODEL) {
  throw new Error(`DocQuad test needs ${missing.join(' and ')}`)
}

// The frame: 16:9, so the model's letterbox pads above and below.
const FRAME_W = 1920
const FRAME_H = 1080

/**
 * Synthetic scene `seed` (WIDTH x HEIGHT, portrait) turned a quarter turn clockwise, which makes it
 * HEIGHT x WIDTH (1440 x 1080), and centred on a black 1920 x 1080 frame. Pixels are moved, not
 * resampled. Returns the frame and the page's corners in it, in the page's own order.
 */
function sceneOn16x9(seed: number): {
  pixels: { data: Uint8ClampedArray; width: number; height: number }
  quad: Quad4
} {
  const scene = renderScene(seed, 'page')
  const left = (FRAME_W - HEIGHT) / 2
  const data = new Uint8ClampedArray(FRAME_W * FRAME_H * 4)
  for (let i = 3; i < data.length; i += 4) data[i] = 255
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      // Clockwise quarter turn: (x, y) goes to (HEIGHT - 1 - y, x).
      const from = (y * WIDTH + x) * 4
      const to = (x * FRAME_W + left + HEIGHT - 1 - y) * 4
      data.set(scene.pixels.data.subarray(from, from + 4), to)
    }
  }
  // In continuous coordinates the pixel centre y + 0.5 goes to HEIGHT - (y + 0.5).
  const quad = (scene.quad as Quad4).map((p) => ({ x: left + HEIGHT - p.y, y: p.x }))
  return { pixels: { data, width: FRAME_W, height: FRAME_H }, quad: quad as unknown as Quad4 }
}

/** `quad` (clockwise on screen) starting at its corner nearest the image's top left: TL, TR, BR, BL by place. */
function byPlace(quad: Quad4): Pt[] {
  const sums = quad.map((p) => p.x + p.y)
  const tl = sums.indexOf(Math.min(...sums))
  return [0, 1, 2, 3].map((i) => quad[(tl + i) % 4] as Pt)
}

describe.skipIf(missing.length > 0)('MakeACopy DocQuad', () => {
  test('synthetic seed 7 on a 1920x1080 frame: corners TL, TR, BR, BL within 2 % of the diagonal', async () => {
    const pipeline = await createBenchPipeline(join(pkg, 'manifest.json'), join(pkg, manifest.file))
    const { pixels, quad } = sceneOn16x9(7)
    const result = await pipeline.detect(pixels)
    expect(result.found).toBe(true)
    const expected = byPlace(quad)
    const diagonal = Math.hypot(FRAME_W, FRAME_H)
    // Each corner against the annotated corner with its name, not the closest of the four ways.
    const errors = (result.quad ?? []).map((p, i) => {
      const e = expected[i] as Pt
      return (Math.hypot(p.x * FRAME_W - e.x, p.y * FRAME_H - e.y) / diagonal) * 100
    })
    expect(errors).toHaveLength(4)
    for (const e of errors) expect(e).toBeLessThan(2)
  }, 60_000)
})
