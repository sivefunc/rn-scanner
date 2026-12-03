// The detector the benchmark measures: the web pipeline (`createEngine`) on the WebAssembly core,
// with the model in onnxruntime-web on its single-threaded wasm backend, the same setup as
// packages/rn-scanner/src/e2e.test.ts. Its results are those of every platform's default
// detector (same core, same model); only its timings are specific to this machine.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import * as ort from 'onnxruntime-web'
import { detectorModel } from 'rn-scanner/src/detectorModel'
import { type ModelManifest, parseManifest } from 'rn-scanner/src/manifest'
import type { FrameResult, Rect } from 'rn-scanner/src/types'
import { checkModelShapes, createEngine, type Pixels } from 'rn-scanner/src/web/engine'
import { loadCore } from 'rn-scanner/src/web/loadCore'

export type { Pixels }

/** What runs and how, written into every summary. */
export const RUNTIME = `onnxruntime-web ${ort.env.versions.web}, wasm backend, 1 thread; Bun ${Bun.version}`

/** A detector for the benchmark: one model, one detection at a time. */
export interface BenchPipeline {
  /**
   * Detects the document in `img` as `detectImage` of the library does: the model sees `crop`
   * (normalized, default the whole image). Never rejects: a failure comes back as `error`.
   */
  detect(img: Pixels, crop?: Rect): Promise<FrameResult>
  /** The model's validated manifest. */
  manifest: ModelManifest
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
  const model = detectorModel(manifest, { threads: 1 })
  // Single-threaded wasm: the same backend on every machine, no worker threads.
  ort.env.wasm.numThreads = 1
  const [core, session] = await Promise.all([
    loadCore(),
    ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ['wasm'] }),
  ])
  checkModelShapes(model, session.inputMetadata, session.outputMetadata)
  const engine = createEngine(core, model, async (input, dims) => {
    const outputs = await session.run({
      [model.inputName]: new ort.Tensor('float32', input, dims),
    })
    const data = outputs[model.outputName]?.data
    if (!(data instanceof Float32Array)) throw new Error(`no float output '${model.outputName}'`)
    return data
  })
  return { detect: (img, crop) => engine.detectImage(img, crop), manifest }
}
