// The web detector's pipeline (engine.ts) without a browser: the WebAssembly core and
// onnxruntime-web in Bun, on the fixture photo. The worker only adds reading pixels from a
// canvas, so these numbers are what the browser computes on the same pixels.
//
// Needs `bun run wasm:build` and the model file (`bun run fetch` in
// packages/models/docaligner-fastvit-t8). Without either the suite is skipped, unless
// REQUIRE_MODEL is set (as in CI's wasm job).

import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import jpeg from 'jpeg-js'
import * as ort from 'onnxruntime-web'
import { detectorModel } from '../detectorModel'
import { type CoordsOutput, type ModelManifest, parseManifest } from '../manifest'
import type { Point, Quad } from '../types'
import { checkModelShapes, createEngine, type Pixels, type RunModel } from './engine'
import { loadCore } from './loadCore'

const modelDir = new URL('../../../models/docaligner-fastvit-t8/', import.meta.url)
const manifest = parseManifest(await Bun.file(new URL('manifest.json', modelDir)).json())
const modelPath = fileURLToPath(new URL(manifest.file, modelDir))
const wasmPath = fileURLToPath(new URL('../../wasm/core.wasm', import.meta.url))
const fixtures = new URL('../../fixtures/', import.meta.url)

const missing = [wasmPath, modelPath].filter((p) => !existsSync(p))
if (missing.length > 0) {
  const message = `The web engine test needs ${missing.join(' and ')}`
  if (process.env.REQUIRE_MODEL) throw new Error(message)
  console.warn(`Skipping the web engine test. ${message}.`)
}

/** The test model's manifest with a `coords` output instead (only for faked runs). */
function asCoords(output: CoordsOutput): ModelManifest {
  const { decoder: _heatmapOnly, ...rest } = manifest
  return { ...rest, output }
}

/** Largest difference of a corner coordinate from the stored one, normalized. */
const PARITY = 1e-4

describe.skipIf(missing.length > 0)('web detector pipeline', async () => {
  const ready = missing.length === 0
  const core = ready ? await loadCore() : (undefined as never)
  // Single-threaded wasm, as the worker runs it.
  ort.env.wasm.numThreads = 1
  const session = ready
    ? await ort.InferenceSession.create(modelPath, { executionProviders: ['wasm'] })
    : (undefined as never)
  const model = detectorModel(manifest)
  const run: RunModel = async (input, dims) => {
    const out = await session.run({ [model.inputName]: new ort.Tensor('float32', input, dims) })
    const data = out[model.outputName]?.data
    if (!(data instanceof Float32Array)) throw new Error('no float output')
    return { [model.outputName]: data }
  }
  const engine = ready ? createEngine(core, model, run) : (undefined as never)

  // The pixels of fixtures/notebook-on-desk-decoded.png: that PNG stores what jpeg-js decodes here.
  const decoded = jpeg.decode(await Bun.file(new URL('notebook-on-desk.jpg', fixtures)).bytes(), {
    useTArray: true,
    formatAsRGBA: true,
  })
  const photo: Pixels = {
    data: new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.length),
    width: decoded.width,
    height: decoded.height,
  }
  const expected = (await Bun.file(new URL('expected-notebook.json', fixtures)).json()) as {
    quad: Point[]
    peaks: number[]
  }
  const maxDiff = (quad: Quad) =>
    Math.max(
      ...quad.map((p, i) => {
        const e = expected.quad[i] as Point
        return Math.max(Math.abs(p.x - e.x), Math.abs(p.y - e.y))
      }),
    )

  test("the model's tensors have the shapes its manifest gives", () => {
    expect(() =>
      checkModelShapes(model, session.inputMetadata, session.outputMetadata),
    ).not.toThrow()
  })

  // The reference of the native self-test (example app) must stay what this pipeline finds.
  // Regenerate it with src/e2e.expected.ts when the pipeline changes on purpose.
  test('detectImage finds the corners of fixtures/expected-notebook.json', async () => {
    const r = await engine.detectImage(photo)
    expect(r.error).toBeUndefined()
    expect(r.found).toBe(true)
    expect(maxDiff(r.quad as Quad)).toBeLessThan(PARITY)
    r.peaks.forEach((p, i) => {
      expect(Math.abs(p - (expected.peaks[i] ?? 0))).toBeLessThan(1e-4)
    })
    expect(r.frame).toEqual({
      width: photo.width,
      height: photo.height,
      timestampMs: 0,
      rotation: 0,
      mirrored: false,
    })
    // The values the native self-test (example app) shows for the same pixels.
    expect(r.metrics?.coverage).toBeCloseTo(0.192, 3)
    expect(r.metrics?.maxAngleDevDeg).toBeCloseTo(8.4, 1)
    expect(r.photo.sharpness).toBeGreaterThan(0)
    const { preprocessMs, inferMs, decodeMs, measureMs, totalMs } = r.timings
    expect(measureMs).toBeGreaterThan(0)
    expect(totalMs).toBeGreaterThanOrEqual(preprocessMs + inferMs + decodeMs + measureMs - 0.1)
  })

  test('detectImage with a crop maps the corners back to the whole image', async () => {
    // Around the page, as a capture's re-detect searches.
    const r = await engine.detectImage(photo, { x: 0.2, y: 0.3, w: 0.6, h: 0.6 })
    expect(r.found).toBe(true)
    // The model saw the page larger: near the whole-image corners, not equal.
    expect(maxDiff(r.quad as Quad)).toBeLessThan(0.01)
    expect(r.quad).not.toEqual((await engine.detectImage(photo)).quad)
    // Metrics stay about the whole image.
    expect(r.metrics?.coverage).toBeCloseTo(0.192, 2)
  })

  test('detectImage reports a bad crop as an error result', async () => {
    const outside = await engine.detectImage(photo, { x: 2, y: 2, w: 1, h: 1 })
    expect(outside.error).toBe('the crop does not overlap the image')
    expect(outside.quad).toBeNull()
    const nan = await engine.detectImage(photo, { x: Number.NaN, y: 0, w: 1, h: 1 })
    expect(nan.error).toBe('the crop needs finite values')
  })

  test('detectFrame measures against the visible region and keeps the timestamp', async () => {
    // A model that sees the whole frame, so only the measuring changes: the right two corners
    // (x 0.68 and 0.75) are near or past the edge of the left 70 %.
    const whole = createEngine(core, { ...model, cropToVisibleRegion: false }, run)
    const cut = await whole.detectFrame(photo, { x: 0, y: 0, w: 0.7, h: 1 }, 1234.5)
    expect(maxDiff(cut.quad as Quad)).toBeLessThan(PARITY)
    expect(cut.metrics?.touchesEdge).toBe(true)
    expect(cut.frame.timestampMs).toBe(1234.5)
    const all = await whole.detectFrame(photo, { x: 0, y: 0, w: 1, h: 1 }, 0)
    expect(all.metrics?.touchesEdge).toBe(false)
  })

  test('detectFrame feeds the model only the visible region when the manifest says so', async () => {
    expect(model.cropToVisibleRegion).toBe(true)
    const visible = { x: 0.2, y: 0.3, w: 0.6, h: 0.6 }
    const frame = await engine.detectFrame(photo, visible, 0)
    const image = await engine.detectImage(photo, visible)
    expect(frame.quad).toEqual(image.quad as Quad)
    expect(frame.quad).not.toEqual((await engine.detectImage(photo)).quad)
  })

  test('a model error becomes an error result', async () => {
    const failing = createEngine(core, model, () => Promise.reject(new Error('boom')))
    const r = await failing.detectImage(photo)
    expect(r.error).toBe('ONNX Runtime: boom')
    expect(r.found).toBe(false)
    expect(r.timings.preprocessMs).toBeGreaterThan(0)
  })

  // A coordinate model, faked: the pipeline decodes its named outputs with the manifest's order.
  describe('coords output', () => {
    const coords = detectorModel(
      asCoords({
        kind: 'coords',
        name: 'points',
        layout: 'xy',
        order: ['TL', 'BL', 'BR', 'TR'],
        presence: { name: 'has_obj', threshold: 0.5 },
      }),
    )
    // TL, BL, BR, TR of a rectangle in the model input.
    const points = new Float32Array([0.2, 0.1, 0.2, 0.9, 0.8, 0.9, 0.8, 0.1])
    const fake =
      (presence: number): RunModel =>
      async () => ({ points, has_obj: new Float32Array([presence]) })

    test('the detector model carries the kind, order and presence', () => {
      expect(coords).toMatchObject({
        outputKind: 'coords',
        outputName: 'points',
        presenceName: 'has_obj',
        threshold: 0.5,
        cornerOrder: ['TL', 'BL', 'BR', 'TR'],
        yx: false,
      })
    })

    test('a present page comes out as TL, TR, BR, BL in the image', async () => {
      const r = await createEngine(core, coords, fake(0.9)).detectImage(photo)
      expect(r.error).toBeUndefined()
      expect(r.found).toBe(true)
      expect(r.confidence).toBeCloseTo(0.9, 6)
      expect(r.peaks.length).toBe(4)
      // Stretched over the whole photo, so input coordinates are image coordinates.
      const want = [0.2, 0.1, 0.8, 0.1, 0.8, 0.9, 0.2, 0.9]
      const got = (r.quad as Quad).flatMap((p) => [p.x, p.y])
      got.forEach((v, i) => {
        expect(v).toBeCloseTo(want[i] ?? 0, 6)
      })
      expect(r.metrics?.coverage).toBeCloseTo(0.48, 3)
      expect(r.fallback).toBe(false)
    })

    test('a low presence is not found, even when the points form a quad', async () => {
      const r = await createEngine(core, coords, fake(0.3)).detectImage(photo)
      expect(r.found).toBe(false)
      expect(r.quad).toBeNull()
      expect(r.confidence).toBeCloseTo(0.3, 6)
    })

    test('a missing output becomes an error result', async () => {
      const r = await createEngine(core, coords, async () => ({ points })).detectImage(photo)
      expect(r.error).toBe("the model returned no output 'has_obj'")
      expect(r.found).toBe(false)
    })

    // Two faked coordinate models: the main one never finds the page, the fallback always does.
    // The switching rule itself is tested in logic/fallback.test.ts; this checks that the engine
    // follows it and labels the results.
    describe('fallback model', () => {
      const counting = (presence: number) => {
        const calls = { n: 0 }
        const run: RunModel = async () => {
          calls.n += 1
          return { points, has_obj: new Float32Array([presence]) }
        }
        return { calls, run }
      }
      const visible = { x: 0, y: 0, w: 1, h: 1 }

      test('a still image tries the fallback only when the main model finds nothing', async () => {
        const second = counting(0.9)
        const found = await createEngine(core, coords, fake(0.9), {
          model: coords,
          run: second.run,
          afterMisses: 5,
        }).detectImage(photo)
        expect(found.fallback).toBe(false)
        expect(second.calls.n).toBe(0)

        const main = counting(0.1)
        const r = await createEngine(core, coords, main.run, {
          model: coords,
          run: second.run,
          afterMisses: 5,
        }).detectImage(photo)
        expect([main.calls.n, second.calls.n]).toEqual([1, 1])
        expect(r.found).toBe(true)
        expect(r.fallback).toBe(true)
        expect(r.confidence).toBeCloseTo(0.9, 6)
      })

      test('camera frames switch after afterMisses misses and give the main model a frame back', async () => {
        const main = counting(0.1)
        const second = counting(0.9)
        const engine2 = createEngine(core, coords, main.run, {
          model: coords,
          run: second.run,
          afterMisses: 2,
        })
        const labels: boolean[] = []
        const runs: [number, number][] = []
        for (let i = 0; i < 6; i++) {
          labels.push((await engine2.detectFrame(photo, visible, i)).fallback)
          runs.push([main.calls.n, second.calls.n])
        }
        // M, B, F, F, B, F (logic/fallback.test.ts: 'ffffff' with n = 2).
        expect(labels).toEqual([false, true, true, true, true, true])
        expect(runs).toEqual([
          [1, 0],
          [2, 1],
          [2, 2],
          [2, 3],
          [3, 4],
          [3, 5],
        ])
      })

      test('after a failed run of the fallback, the next camera frame goes to the main model', async () => {
        const main = counting(0.1)
        let secondCalls = 0
        // Finds the page once, then fails on every run.
        const failing: RunModel = async () => {
          secondCalls += 1
          if (secondCalls > 1) throw new Error('boom')
          return { points, has_obj: new Float32Array([0.9]) }
        }
        const engine2 = createEngine(core, coords, main.run, {
          model: coords,
          run: failing,
          afterMisses: 1,
        })
        // Frame 0: the main model misses, the fallback finds the page; frame 1 goes to it.
        expect((await engine2.detectFrame(photo, visible, 0)).fallback).toBe(true)
        const failed = await engine2.detectFrame(photo, visible, 1)
        expect(failed.error).toBe('ONNX Runtime: boom')
        expect([main.calls.n, secondCalls]).toEqual([1, 2])
        // Frame 2: the main model again, not the failing fallback.
        await engine2.detectFrame(photo, visible, 2)
        expect(main.calls.n).toBe(2)
      })

      test('an error of the fallback becomes an error result', async () => {
        const r = await createEngine(core, coords, fake(0.1), {
          model: coords,
          run: () => Promise.reject(new Error('boom')),
          afterMisses: 1,
        }).detectImage(photo)
        expect(r.error).toBe('ONNX Runtime: boom')
        expect(r.fallback).toBe(false)
      })
    })
  })

  test('warpImage straightens the page into an opaque image', () => {
    const clear = { ...photo, data: photo.data.map((v, i) => (i % 4 === 3 ? 100 : v)) }
    const page = engine.warpImage(clear, expected.quad as unknown as Quad, 'gray')
    // The longer of each pair of opposite edges, in pixels: about 588 by 393 here.
    expect(Math.abs(page.width - 588)).toBeLessThanOrEqual(2)
    expect(Math.abs(page.height - 393)).toBeLessThanOrEqual(2)
    const px = new Uint8Array(page.buffer)
    expect(px.length).toBe(page.width * page.height * 4)
    expect(px[3]).toBe(255)
    expect(px[0]).toBe(px[1] as number)
    const flat: Quad = [
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.5 },
    ]
    expect(() => engine.warpImage(photo, flat, 'color')).toThrow('the quad is not valid')
  })
})

describe('checkModelShapes', () => {
  const model = detectorModel(manifest)
  const { input, output } = { input: [1, 3, 256, 256], output: [1, 4, 128, 128] }
  const meta = (inShape?: (number | string)[], outShape?: (number | string)[]) =>
    [
      [{ name: model.inputName, shape: inShape }],
      [{ name: model.outputName, shape: outShape }],
    ] as const

  test('accepts equal and dynamic dimensions, and an input that does not state its shape', () => {
    expect(() => checkModelShapes(model, ...meta(input, output))).not.toThrow()
    expect(() => checkModelShapes(model, ...meta(['batch', 3, -1, 256], output))).not.toThrow()
    expect(() => checkModelShapes(model, ...meta(undefined, output))).not.toThrow()
    expect(() => checkModelShapes(model, ...meta([], output))).not.toThrow()
  })

  // The native detector binds the output to one shape before the run, and ONNX Runtime fails a
  // run whose output has another; such a model is refused on every platform.
  test('refuses an output that does not state its shape', () => {
    expect(() => checkModelShapes(model, ...meta(input, []))).toThrow(
      "the model's output 'heatmap' does not state its shape; the manifest gives [1, 4, 128, 128]",
    )
    expect(() => checkModelShapes(model, ...meta(input, undefined))).toThrow(/does not state/)
  })

  test('rejects a fixed dimension that differs, another rank, or a missing tensor', () => {
    expect(() => checkModelShapes(model, ...meta([1, 3, 320, 320], output))).toThrow(/shape/)
    expect(() => checkModelShapes(model, ...meta(input, [1, 4, 128]))).toThrow(/shape/)
    expect(() => checkModelShapes(model, [], meta(input, output)[1])).toThrow(/no input/)
    expect(() => checkModelShapes(model, meta(input, output)[0], [])).toThrow(/no output/)
  })

  test('a coords model: points [1, 8] or [1, 4, 2], presence [1, 1] or [1]', () => {
    const coords = detectorModel(
      asCoords({
        kind: 'coords',
        name: 'points',
        layout: 'xy',
        order: ['TL', 'TR', 'BR', 'BL'],
        presence: { name: 'has_obj', threshold: 0.5 },
      }),
    )
    const ins = [{ name: coords.inputName, shape: input }]
    const outs = (points: number[], presence: number[]) => [
      { name: 'points', shape: points },
      { name: 'has_obj', shape: presence },
    ]
    expect(() => checkModelShapes(coords, ins, outs([1, 8], [1, 1]))).not.toThrow()
    expect(() => checkModelShapes(coords, ins, outs([1, 4, 2], [1]))).not.toThrow()
    expect(() => checkModelShapes(coords, ins, outs([1, 4], [1, 1]))).toThrow(/\[1, 8\] or/)
    expect(() => checkModelShapes(coords, ins, outs([1, 8], [1, 2]))).toThrow(/has_obj/)
    expect(() => checkModelShapes(coords, ins, outs([1, 8], []).slice(0, 1))).toThrow(
      /no output named 'has_obj'/,
    )
  })
})
