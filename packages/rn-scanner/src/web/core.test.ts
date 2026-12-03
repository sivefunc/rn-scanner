// Tests of the WebAssembly core through its TypeScript wrapper. The C++ suite itself runs
// against the same wasm build as `bun packages/rn-scanner/wasm/core_tests.js`; these cover what it
// cannot: parity with the native build and the marshalling of arguments and results.
//
// Needs `bun run wasm:build`. Without the build the suite is skipped, unless REQUIRE_WASM is set
// (as in CI), which turns the missing build into a failure.

import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { InputSpec, InputTransform, Quad } from '../types'
import type { Core } from './core'
import { loadCore } from './loadCore'

const built = existsSync(fileURLToPath(new URL('../../wasm/core.wasm', import.meta.url)))
if (!built) {
  if (process.env.REQUIRE_WASM) throw new Error('core.wasm is missing: run `bun run wasm:build`')
  console.warn('Skipping the WebAssembly core tests: run `bun run wasm:build` first.')
}

const fixtures = new URL('./fixtures/', import.meta.url)

interface ParityFixture {
  width: number
  height: number
  cases: { name: string; tensor: string; spec: InputSpec; transform: InputTransform }[]
}

/** The gradient of cpp/core/tools/parity_fixture.cpp; keep the two in sync. */
function gradient(width: number, height: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      px[i] = Math.floor((x * 255) / (width - 1))
      px[i + 1] = Math.floor((y * 255) / (height - 1))
      px[i + 2] = (x * 7 + y * 13) % 256
      px[i + 3] = 255
    }
  }
  return px
}

/** An RGBA image filled with one color. */
function solid(width: number, height: number, rgba: [number, number, number, number]) {
  const px = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < px.length; i += 4) px.set(rgba, i)
  return px
}

function maxAbsDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let max = 0
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs((a[i] ?? 0) - (b[i] ?? 0)))
  return max
}

describe.skipIf(!built)('WebAssembly core', async () => {
  const core: Core = built ? await loadCore() : (undefined as never)
  const fixture = (await Bun.file(
    new URL('preprocess-parity.json', fixtures),
  ).json()) as ParityFixture

  // Regenerate the reference with cpp/core/tools/parity_fixture.cpp after a change to preprocess.
  const expectParity = async () => {
    const image = gradient(fixture.width, fixture.height)
    for (const c of fixture.cases) {
      const expected = new Float32Array(await Bun.file(new URL(c.tensor, fixtures)).arrayBuffer())
      const { tensor, transform } = core.preprocessRgba(
        image,
        fixture.width,
        fixture.height,
        c.spec,
      )
      expect(tensor.length).toBe(expected.length)
      expect(maxAbsDiff(tensor, expected)).toBeLessThanOrEqual(1e-6)
      const t = [transform.sx, transform.sy, transform.tx, transform.ty]
      const e = [c.transform.sx, c.transform.sy, c.transform.tx, c.transform.ty]
      expect(maxAbsDiff(t, e)).toBeLessThanOrEqual(1e-6)
    }
  }

  test('preprocessRgba matches the native build within 1e-6', expectParity)

  test('results stay right after the wasm memory grows', async () => {
    // 4096 x 4096 RGBA is 64 MiB, more than the initial memory: the module has to grow it, which
    // detaches every view taken before.
    const big = 4096
    core.measureLuma(solid(big, big, [0, 0, 0, 255]), big, big, { x: 0, y: 0, w: 1, h: 1 })
    await expectParity()
  })

  test('version is the core version string', () => {
    expect(core.version).toMatch(/^\d+\.\d+\.\d+$/)
  })

  test('preprocessRgba feeds the crop and maps back to the whole image', () => {
    const spec = fixture.cases[0]?.spec as InputSpec
    const stretch: InputSpec = { ...spec, resize: 'stretch' }
    const image = gradient(fixture.width, fixture.height)
    const crop = { x: 0.25, y: 0.5, w: 0.5, h: 0.25 }
    const { transform } = core.preprocessRgba(image, fixture.width, fixture.height, stretch, crop)
    // Stretch maps the input's 0..1 onto the crop: x' = 0.5 x + 0.25, y' = 0.25 y + 0.5.
    expect([transform.sx, transform.sy, transform.tx, transform.ty]).toEqual([0.5, 0.25, 0.25, 0.5])
    const whole = core.preprocessRgba(image, fixture.width, fixture.height, stretch).tensor
    const cropped = core.preprocessRgba(image, fixture.width, fixture.height, stretch, crop).tensor
    expect(maxAbsDiff(whole, cropped)).toBeGreaterThan(0.1)
  })

  test('decodeHeatmaps returns the corners in the image and the peaks in TL, TR, BR, BL order', () => {
    const h = 6
    const w = 10
    const data = new Float32Array(4 * h * w)
    // One hot pixel per channel (x, y) with a distinct peak value.
    const hot = [
      [1, 1, 0.9],
      [8, 1, 0.8],
      [8, 4, 0.7],
      [1, 4, 0.6],
    ] as const
    hot.forEach(([x, y, v], c) => {
      data[(c * h + y) * w + x] = v
    })
    const t = { sx: 0.5, sy: 2, tx: 0.25, ty: -0.5 }
    const d = core.decodeHeatmaps(data, h, w, 0.5, t)
    expect(d.found).toBe(true)
    hot.forEach(([x, y], c) => {
      expect(d.quad[c]?.x).toBeCloseTo(t.sx * ((x + 0.5) / w) + t.tx, 6)
      expect(d.quad[c]?.y).toBeCloseTo(t.sy * ((y + 0.5) / h) + t.ty, 6)
    })
    expect(Array.from(d.peaks)).toEqual(hot.map(([, , v]) => Math.fround(v)))
    expect(d.confidence).toBeCloseTo(0.6, 6)
  })

  // The cases of decode_test.cpp's decodeCoords tests, through the wrapper: the C++ suite already
  // runs on this build (core_tests.js), so this checks the marshalling of every argument.
  describe('decodeCoords', () => {
    const square = new Float32Array([0.1, 0.1, 0.9, 0.1, 0.9, 0.9, 0.1, 0.9])
    const inOrder = ['TL', 'TR', 'BR', 'BL'] as const
    const identity = { sx: 1, sy: 1, tx: 0, ty: 0 }
    const expectQuad = (q: Quad, xy: ArrayLike<number>, t: InputTransform = identity) => {
      const got = q.flatMap((p) => [p.x, p.y])
      const want = Array.from(xy, (v, i) => (i % 2 === 0 ? t.sx * v + t.tx : t.sy * v + t.ty))
      expect(maxAbsDiff(got, want)).toBeLessThanOrEqual(1e-6)
    }

    test('keeps the corners and the presence of a found page', () => {
      const d = core.decodeCoords(square, 0.9, 0.5, inOrder, false, identity)
      expect(d.found).toBe(true)
      expect(d.confidence).toBeCloseTo(0.9, 6)
      expect(Array.from(d.peaks)).toEqual([0.9, 0.9, 0.9, 0.9].map(Math.fround))
      expectQuad(d.quad, square)
    })

    test('without a presence output, confidence is 1', () => {
      const d = core.decodeCoords(square, null, 0.5, inOrder, false, identity)
      expect([d.found, d.confidence]).toEqual([true, 1])
    })

    test('a presence below the threshold is not found', () => {
      const d = core.decodeCoords(square, 0.4, 0.5, inOrder, false, identity)
      expect(d.found).toBe(false)
      expect(d.confidence).toBeCloseTo(0.4, 6)
    })

    test('maps the model order to TL, TR, BR, BL', () => {
      const ccw = new Float32Array([0.1, 0.1, 0.1, 0.9, 0.9, 0.9, 0.9, 0.1])
      const d = core.decodeCoords(ccw, null, 0.5, ['TL', 'BL', 'BR', 'TR'], false, identity)
      expect(d.found).toBe(true)
      expectQuad(d.quad, square)
      expect(core.decodeCoords(ccw, null, 0.5, inOrder, false, identity).found).toBe(false)
      expect(
        core.decodeCoords(square, null, 0.5, ['TL', 'TR', 'BR', 'TR'], false, identity).found,
      ).toBe(false)
    })

    test('reads y, x pairs', () => {
      const yx = new Float32Array([0.1, 0.2, 0.1, 0.4, 0.9, 0.4, 0.9, 0.2])
      const d = core.decodeCoords(yx, null, 0.5, inOrder, true, identity)
      expect(d.found).toBe(true)
      expectQuad(d.quad, [0.2, 0.1, 0.4, 0.1, 0.4, 0.9, 0.2, 0.9])
      expect(core.decodeCoords(yx, null, 0.5, inOrder, false, identity).found).toBe(false)
    })

    test('a mirrored quad or a corner outside the input is not found', () => {
      const mirrored = new Float32Array([0.9, 0.1, 0.1, 0.1, 0.1, 0.9, 0.9, 0.9])
      expect(core.decodeCoords(mirrored, 0.99, 0.5, inOrder, false, identity).found).toBe(false)
      const outside = square.slice()
      outside[0] = -0.01
      expect(core.decodeCoords(outside, null, 0.5, inOrder, false, identity).found).toBe(false)
    })

    test('maps the corners to the image with the transform', () => {
      const t = { sx: 0.8, sy: 1.4, tx: 0.1, ty: -0.2 }
      const d = core.decodeCoords(square, null, 0.5, inOrder, false, t)
      expect(d.found).toBe(true)
      expectQuad(d.quad, square, t)
    })

    test('refuses a wrong number of values', () => {
      expect(() =>
        core.decodeCoords(new Float32Array(6), null, 0.5, inOrder, false, identity),
      ).toThrow(RangeError)
    })
  })

  test('measureQuad passes the quad and reports the edge flag', () => {
    const quad: Quad = [
      { x: 0.1, y: 0.2 },
      { x: 0.9, y: 0.2 },
      { x: 0.9, y: 0.8 },
      { x: 0.1, y: 0.8 },
    ]
    const m = core.measureQuad(quad, 1, 0.05)
    expect(m.coverage).toBeCloseTo(0.48, 5)
    expect(m.maxAngleDevDeg).toBeCloseTo(0, 3)
    expect(m.touchesEdge).toBe(false)
    expect(core.measureQuad(quad, 1, 0.15).touchesEdge).toBe(true)
    // Against the left half of the image the quad is cut by the right border and covers 0.96.
    const half = core.measureQuad(quad, 1, 0.05, { x: 0, y: 0, w: 0.5, h: 1 })
    expect(half.coverage).toBeCloseTo(0.96, 5)
    expect(half.touchesEdge).toBe(true)
  })

  test('measureLuma converts RGBA to BT.601 luma', () => {
    // Pure red has luma (77 * 255 + 128) >> 8 = 77; a wrong channel order gives 150 or 29.
    const p = core.measureLuma(solid(64, 48, [255, 0, 0, 255]), 64, 48, { x: 0, y: 0, w: 1, h: 1 })
    expect(p.brightness).toBeCloseTo(77 / 255, 6)
    expect(p.glare).toBe(0)
    expect(p.sharpness).toBe(0)
  })

  test('warpPerspective keeps the orientation of the image', () => {
    // Quadrants: red TL, green TR, blue BL, white BR.
    const width = 40
    const height = 20
    const img = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const right = x >= width / 2
        const bottom = y >= height / 2
        const color = bottom
          ? right
            ? [255, 255, 255, 255]
            : [0, 0, 255, 255]
          : right
            ? [0, 255, 0, 255]
            : [255, 0, 0, 255]
        img.set(color, (y * width + x) * 4)
      }
    }
    const whole: Quad = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ]
    const out = core.warpPerspective(img, width, height, whole)
    expect(out?.width).toBe(width)
    expect(out?.height).toBe(height)
    const at = (x: number, y: number) =>
      Array.from(out?.data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4) ?? [])
    expect(at(5, 5)).toEqual([255, 0, 0, 255])
    expect(at(35, 5)).toEqual([0, 255, 0, 255])
    expect(at(5, 15)).toEqual([0, 0, 255, 255])
    expect(at(35, 15)).toEqual([255, 255, 255, 255])

    const point = { x: 0.5, y: 0.5 }
    expect(core.warpPerspective(img, width, height, [point, point, point, point])).toBeNull()
  })

  test('loadCore fetches core.wasm from the location it is given', async () => {
    const wasm = new URL('../../wasm/core.wasm', import.meta.url)
    const other = await loadCore(wasm)
    const all: Quad = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ]
    expect(other.measureQuad(all, 1, 0).coverage).toBe(1)
    // A location with nothing there fails, so the argument is what is used.
    await expect(loadCore(new URL('./missing/core.wasm', fixtures))).rejects.toThrow()
  })

  test('enhance writes the result back and keeps alpha', () => {
    const data = new Uint8ClampedArray([255, 0, 0, 200, 0, 0, 255, 100])
    core.enhance({ data, width: 2, height: 1 }, 'gray')
    expect(Array.from(data)).toEqual([77, 77, 77, 200, 29, 29, 29, 100])
  })
})
