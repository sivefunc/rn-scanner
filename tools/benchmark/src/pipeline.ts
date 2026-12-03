// The detector the benchmark measures: the web pipeline (`createEngine`) on the WebAssembly core,
// with the model in onnxruntime-web on its single-threaded wasm backend, the same setup as
// packages/rn-scanner/src/e2e.test.ts. Its results are those of `detectImage` on every platform
// (same core, same model, the whole image unless a crop is given); live camera frames of a model
// whose manifest says `crop: visible-preview` show the model only the visible part of the preview.
// Only its timings are specific to this machine.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import * as ort from 'onnxruntime-web'
import { detectorModel } from 'rn-scanner/src/detectorModel'
import { type ModelManifest, parseManifest } from 'rn-scanner/src/manifest'
import type { FrameResult, Rect } from 'rn-scanner/src/types'
import { checkModelShapes, createEngine, outputNames, type Pixels } from 'rn-scanner/src/web/engine'
import { loadCore } from 'rn-scanner/src/web/loadCore'

export type { Pixels }

/** What runs and how, written into every summary. */
export const RUNTIME = `onnxruntime-web ${ort.env.versions.web}, wasm backend, 1 thread; Bun ${Bun.version}`

/** A detector for the benchmark: one model, one detection at a time. */
export interface BenchPipeline {
  /**
   * Detects the document in `img` as `detectImage` of the library does: the model sees `crop`
   * (normalized, default the whole image). A failure of the model or the decoding comes back as
   * `error`; it rejects only when `img` is not RGBA pixels of its size (from the preprocessing).
   */
  detect(img: Pixels, crop?: Rect): Promise<FrameResult>
  /** The model's validated manifest. */
  manifest: ModelManifest
}

/** Options of `loadBenchPipeline`. */
export interface BenchPipelineOptions {
  /**
   * Reads the model's corners in the opposite order before decoding: its corners 1 and 3 swapped
   * (heatmap channels, or the coordinate pairs), so TL, TR, BR, BL is read as TL, BL, BR, TR.
   * `model:check` uses it to tell a model whose corners wind the other way. Default false.
   */
  readonly reverseCorners?: boolean
}

/**
 * Loads the core and the model file `model` with `manifest`, and checks the model's tensor names
 * and shapes against the manifest (`checkModelShapes`). It does not check the sha256.
 *
 * @throws (rejects) when ONNX Runtime cannot load the model, a tensor's name or shape differs from
 *   the manifest, or the core is not built (`bun run wasm:build`).
 */
export async function loadBenchPipeline(
  manifest: ModelManifest,
  model: Uint8Array,
  options: BenchPipelineOptions = {},
): Promise<BenchPipeline> {
  const detector = detectorModel(manifest, { threads: 1 })
  // Single-threaded wasm: the same backend on every machine, no worker threads.
  ort.env.wasm.numThreads = 1
  const [core, session] = await Promise.all([
    loadCore(),
    ort.InferenceSession.create(model, { executionProviders: ['wasm'] }),
  ])
  checkModelShapes(detector, session.inputMetadata, session.outputMetadata)
  const names = outputNames(detector)
  const engine = createEngine(core, detector, async (input, dims) => {
    const outputs = await session.run({
      [detector.inputName]: new ort.Tensor('float32', input, dims),
    })
    const result: Record<string, Float32Array> = {}
    for (const name of names) {
      const data = outputs[name]?.data
      if (!(data instanceof Float32Array)) throw new Error(`no float output '${name}'`)
      result[name] = data
    }
    if (options.reverseCorners) {
      const corners = result[detector.outputName] as Float32Array
      result[detector.outputName] = swapCorners1And3(corners)
    }
    return result
  })
  return { detect: (img, crop) => engine.detectImage(img, crop), manifest }
}

/**
 * The model's four corners with the second and the fourth swapped: four heatmap planes, or four
 * coordinate pairs (8 values), split the same way into four equal blocks.
 */
function swapCorners1And3(data: Float32Array): Float32Array {
  const block = data.length / 4
  const out = data.slice()
  out.set(data.subarray(3 * block, 4 * block), block)
  out.set(data.subarray(block, 2 * block), 3 * block)
  return out
}

/**
 * Loads the core and the model of `manifestPath` and checks the model file against the
 * manifest's sha256 and tensor shapes.
 *
 * @param manifestPath Path of the model package's `manifest.json`.
 * @param modelPath Path of the model file it names.
 * @throws (rejects) when the manifest is invalid, the file's sha256 differs, or the core is not
 *   built (`bun run wasm:build`).
 */
export async function createBenchPipeline(
  manifestPath: string,
  modelPath: string,
): Promise<BenchPipeline> {
  const manifest = parseManifest(JSON.parse(readFileSync(manifestPath, 'utf8')))
  const bytes = readFileSync(modelPath)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== manifest.sha256) {
    throw new Error(`${modelPath}: sha256 ${sha256}, the manifest gives ${manifest.sha256}`)
  }
  return loadBenchPipeline(manifest, new Uint8Array(bytes))
}
