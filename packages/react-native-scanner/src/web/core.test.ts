// Tests of the WebAssembly core through its TypeScript wrapper. The C++ suite itself runs
// against the same wasm build as `bun packages/react-native-scanner/wasm/core_tests.js`; these cover what it
// cannot: parity with the native build and the marshalling of arguments and results.
//
// Needs `bun run wasm:build`. Without the build the suite is skipped, unless REQUIRE_WASM is set
// (as in CI), which turns the missing build into a failure.

import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { InputSpec, InputTransform, Quad } from '../types'
import type { Core, YuvPixels } from './core'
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

  test("version is the package's version", async () => {
    const { version } = await Bun.file(new URL('../../package.json', import.meta.url)).json()
    expect(core.version).toBe(version)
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

  describe('a camera frame in YCbCr', () => {
    const W = 96
    const H = 128
    /** Slow changes of color, which the halved chroma keeps; each channel goes its own way. */
    const scene = new Uint8ClampedArray(W * H * 4)
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        scene.set([40 + x * 2, 30 + y, 200 - x - y / 2, 255], (y * W + x) * 4)
      }
    }
    /** `scene` in the core's memory, laid out as `layout` and with `pad` bytes after each row. */
    const inCore = (layout: 'NV12' | 'I420', videoRange: boolean, pad = 0): YuvPixels => {
      const stride = W + pad
      const step = layout === 'NV12' ? 2 : 1
      const uvStride = (W / 2) * step + pad
      const u = stride * H
      const v = layout === 'NV12' ? u + 1 : u + uvStride * (H / 2)
      const memory = core.yuvMemory(u + 2 * uvStride * H)
      memory.fill(255)
      const [black, gain, chroma] = videoRange ? [16, 219 / 255, 224 / 255] : [0, 1, 1]
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const [r = 0, g = 0, b = 0] = scene.subarray((y * W + x) * 4)
          const luma = 0.299 * r + 0.587 * g + 0.114 * b
          memory[y * stride + x] = Math.round(black + luma * gain)
          const at = (y >> 1) * uvStride + (x >> 1) * step
          memory[u + at] = Math.round(128 + ((b - luma) / 1.772) * chroma)
          memory[v + at] = Math.round(128 + ((r - luma) / 1.402) * chroma)
        }
      }
      const uv = { u, v, stride: uvStride, step } as const
      return { width: W, height: H, y: { offset: 0, stride }, uv }
    }
    // Values 0..1: the differences below are shares of the whole range.
    const spec: InputSpec = {
      width: 32,
      height: 32,
      layout: 'NCHW',
      channels: 'BGR',
      scale: 1 / 255,
      mean: [0, 0, 0],
      std: [1, 1, 1],
      resize: 'letterbox',
      pad: 114,
    }
    const expected = () => core.preprocessRgba(scene, W, H, spec)
    /**
     * Largest difference allowed: the rounding of both conversions, and the chroma's half resolution. Codes
     * of video range are rounded twice, and a step of one of them is 1.16 (luma) or 1.14 (chroma) of full
     * range: up to 1.6 of 255 more, with the 1.772 that the chroma counts in blue.
     */
    const limit = (videoRange: boolean) => 0.02 + (videoRange ? 1.6 / 255 : 0)

    test.each([
      ['NV12', false, 0],
      ['NV12', true, 0],
      ['I420', false, 0],
      ['I420', true, 32],
      ['NV12', false, 32],
    ] as const)(
      '%s, video range %p, %i bytes of padding: the input of RGBA',
      (layout, videoRange, pad) => {
        const { tensor, transform } = core.preprocessYuv(
          core.fitYuv(inCore(layout, videoRange, pad), 128, videoRange),
          spec,
        )
        expect(maxAbsDiff(tensor, expected().tensor)).toBeLessThan(limit(videoRange))
        expect(transform).toEqual(expected().transform)
      },
    )

    test('shrunk, it is the same picture, and the limits of its luma keep their meaning', () => {
      const region = { x: 0.1, y: 0.2, w: 0.5, h: 0.6 }
      const whole = core.measureLuma(scene, W, H, region)
      for (const layout of ['NV12', 'I420'] as const) {
        const small = core.fitYuv(inCore(layout, true, 32), 96, true)
        expect([small.width, small.height]).toEqual([72, 96])
        const { tensor } = core.preprocessYuv(small, spec)
        expect(maxAbsDiff(tensor, expected().tensor)).toBeLessThan(limit(true))
        const { brightness, glare } = core.measureLumaYuv(small, region)
        expect(brightness).toBeCloseTo(whole.brightness, 2)
        expect(glare).toBe(0)
      }
      const frame = inCore('I420', false)
      expect(core.fitYuv(frame, 128, false)).toBe(frame)
    })

    test('codes outside of video range are black and white, as on a canvas', () => {
      const frame = inCore('I420', true)
      const memory = core.yuvMemory(W * H * 1.5)
      memory.fill(128)
      memory.fill(0, 0, (W * H) / 2)
      memory.fill(255, (W * H) / 2, W * H)
      const { tensor } = core.preprocessYuv(core.fitYuv(frame, 128, true), spec)
      expect(Math.min(...tensor)).toBe(0)
      expect(Math.max(...tensor)).toBe(1)
    })
  })

  test('measureLuma converts RGBA to BT.601 luma', () => {
    // Pure red has luma (77 * 255 + 128) >> 8 = 77; a wrong channel order gives 150 or 29.
    const p = core.measureLuma(solid(64, 48, [255, 0, 0, 255]), 64, 48, { x: 0, y: 0, w: 1, h: 1 })
    expect(p.brightness).toBeCloseTo(77 / 255, 6)
    expect(p.glare).toBe(0)
    expect(p.sharpness).toBe(0)
  })

  test('measureLuma measures only the region, and reports the glare', () => {
    // The region is columns 2 to 5 of rows 4 and 5, eight pixels: two white, one gray, five black.
    // Everything around it is lighter, so any other region gives other values.
    const image = solid(8, 8, [200, 200, 200, 255])
    for (let y = 4; y < 6; y++) {
      for (let x = 2; x < 6; x++) image.set([0, 0, 0, 255], (y * 8 + x) * 4)
    }
    image.set([255, 255, 255, 255], (4 * 8 + 2) * 4)
    image.set([255, 255, 255, 255], (5 * 8 + 5) * 4)
    image.set([51, 51, 51, 255], (4 * 8 + 3) * 4)
    const p = core.measureLuma(image, 8, 8, { x: 0.25, y: 0.5, w: 0.5, h: 0.25 })
    expect(p.brightness).toBeCloseTo((255 + 255 + 51) / 8 / 255, 6)
    expect(p.glare).toBe(2 / 8)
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

  test('enhance writes the result back and keeps alpha', () => {
    const data = new Uint8ClampedArray([255, 0, 0, 200, 0, 0, 255, 100])
    core.enhance({ data, width: 2, height: 1 }, 'gray')
    expect(Array.from(data)).toEqual([77, 77, 77, 200, 29, 29, 29, 100])
  })
})
