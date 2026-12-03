// Inference time of every model package on this computer, measured on the same frames in one
// process, the models taking turns on each frame, so that the ratios between models hold even if
// the machine's speed drifts during the run. Writes `tools/benchmark/results/speed-<name>.json`.
//
//   bun tools/benchmark/src/speed.ts --name mac [--frames 40]
//
// These are computer timings (onnxruntime-web, wasm backend, one thread), not phone timings: the
// providers page shows them only as ratios to the default model, labeled with the machine. Run it
// with nothing else busy on the machine.

import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { cpus, platform, release } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { percentile } from './metrics'
import { type BenchPipeline, createBenchPipeline, RUNTIME } from './pipeline'
import { PAGE_SEEDS, renderScene } from './synthetic'

/** The committed result of one run. */
export interface SpeedSummary {
  /** The CPU's name, as the OS reports it. */
  machine: string
  os: string
  /** On macOS, `pmset`'s power source ("AC Power" or "Battery Power"); null elsewhere. */
  power: string | null
  runtime: string
  /** Synthetic scenes (page seeds 0..frames-1) each model ran on, after one warm-up frame. */
  frames: number
  /** Per model package id: the model file's size, and the inference time per frame in ms. */
  models: Record<string, { fileBytes: number; inferMs: { p50: number; p95: number } }>
  date: string
}

const { values: args } = parseArgs({
  options: { name: { type: 'string' }, frames: { type: 'string', default: '40' } },
})
if (!args.name || !/^[a-z0-9-]+$/.test(args.name)) {
  console.error('Usage: bun tools/benchmark/src/speed.ts --name <lowercase name> [--frames N]')
  process.exit(2)
}
const frameCount = Number(args.frames)
if (!Number.isSafeInteger(frameCount) || frameCount < 1) {
  console.error('--frames must be a positive integer')
  process.exit(2)
}

// A path, not `URL.pathname`, which keeps escapes such as `%20` for a space.
const modelsDir = fileURLToPath(new URL('../../../packages/models/', import.meta.url))
const pipelines: { id: string; fileBytes: number; pipeline: BenchPipeline }[] = []
for (const dir of readdirSync(modelsDir).sort()) {
  const manifestPath = join(modelsDir, dir, 'manifest.json')
  const { id, file } = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    id: string
    file: string
  }
  const modelPath = join(modelsDir, dir, file)
  pipelines.push({
    id,
    fileBytes: statSync(modelPath).size,
    pipeline: await createBenchPipeline(manifestPath, modelPath),
  })
}

const times = new Map<string, number[]>(pipelines.map((p) => [p.id, []]))
for (let seed = PAGE_SEEDS.first - 1; seed < PAGE_SEEDS.first + frameCount; seed++) {
  const img = renderScene(Math.max(seed, 0), 'page').pixels
  // The first frame warms every session up and is not counted. The starting model rotates.
  for (let k = 0; k < pipelines.length; k++) {
    const p = pipelines[(seed + 1 + k) % pipelines.length] as (typeof pipelines)[number]
    const r = await p.pipeline.detect(img)
    // A failed run has a time too (until the failure); it is not an inference time.
    if (r.error) {
      console.error(`${p.id}, seed ${Math.max(seed, 0)}: ${r.error}`)
      process.exit(1)
    }
    if (seed >= PAGE_SEEDS.first) times.get(p.id)?.push(r.timings.inferMs)
  }
}

const power =
  platform() === 'darwin'
    ? (/'([^']+)'/.exec(execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' }))?.[1] ?? null)
    : null
const round = (v: number) => Number(v.toFixed(2))
const summary: SpeedSummary = {
  machine: cpus()[0]?.model ?? 'unknown',
  os: `${platform()} ${release()}`,
  power,
  runtime: RUNTIME,
  frames: frameCount,
  models: Object.fromEntries(
    pipelines.map((p) => {
      const t = times.get(p.id) ?? []
      return [
        p.id,
        {
          fileBytes: p.fileBytes,
          inferMs: { p50: round(percentile(t, 50)), p95: round(percentile(t, 95)) },
        },
      ]
    }),
  ),
  date: new Date().toISOString().slice(0, 10),
}
const out = new URL(`../results/speed-${args.name}.json`, import.meta.url)
writeFileSync(out, `${JSON.stringify(summary, null, 2)}\n`)
console.log(JSON.stringify(summary, null, 2))
