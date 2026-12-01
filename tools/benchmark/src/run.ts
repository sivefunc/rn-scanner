// The benchmark CLI: runs one provider (a model package) over one dataset, writes one row per
// frame to `<out>/<provider>-<dataset>.csv.gz` and the summary to
// `tools/benchmark/results/<provider>-<dataset>.json`. See tools/benchmark/README.md.
//
//   bun run bench --provider packages/models/docaligner-fastvit-t8 --dataset smartdoc \
//     --smartdoc <dir> [--every N] --out <dir>
//   bun run bench --provider packages/models/docaligner-fastvit-t8 --dataset synthetic \
//     [--every N] --out <dir>

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import jpeg from 'jpeg-js'
import { aggregate, cornerErrorPct, type FrameScore, jaccardSmartDoc, type Quad4 } from './metrics'
import { createBenchPipeline, type Pixels, RUNTIME } from './pipeline'
import { loadSmartDoc } from './smartdoc'
import { drawScene, EMPTY_SEEDS, PAGE_SEEDS, renderScene } from './synthetic'

/** One frame to measure: its pixels, and its document when it has one. */
interface BenchFrame {
  readonly id: string
  readonly background: string
  /** The page in pixels, corners in the page's own order; null for a scene with no document. */
  readonly gt: Quad4 | null
  /** Size of the page in its own units, for the Jaccard index. */
  readonly docW: number
  readonly docH: number
  pixels(): Promise<Pixels>
}

/** The committed summary of one run. */
export interface BenchSummary {
  provider: string
  modelSha256: string
  dataset: 'smartdoc15-ch1' | 'synthetic'
  every: number
  frames: number
  found: number
  meanJI: number
  meanJIByBackground: Record<string, number>
  cornerErrPct: { p50: number; p95: number }
  falsePositiveRate: number | null
  trainingData: string
  runtime: string
  date: string
}

const USAGE = `Usage:
  bun run bench --provider <model package dir> --dataset smartdoc --smartdoc <dir> [--every N] --out <dir>
  bun run bench --provider <model package dir> --dataset synthetic [--every N] --out <dir>`

const { values: args } = parseArgs({
  options: {
    provider: { type: 'string' },
    dataset: { type: 'string' },
    smartdoc: { type: 'string' },
    every: { type: 'string', default: '1' },
    out: { type: 'string' },
  },
})

function fail(message: string): never {
  console.error(`${message}\n${USAGE}`)
  process.exit(2)
}

if (!args.provider || !args.out) fail('--provider and --out are required')
const every = Number(args.every)
if (!Number.isInteger(every) || every < 1) fail('--every must be a positive integer')

const providerDir = resolve(args.provider)
const manifestPath = join(providerDir, 'manifest.json')
const { file } = (await Bun.file(manifestPath).json()) as { file: string }
const pipeline = await createBenchPipeline(manifestPath, join(providerDir, file))
const { manifest } = pipeline

async function readJpeg(path: string): Promise<Pixels> {
  const img = jpeg.decode(await Bun.file(path).bytes(), {
    useTArray: true,
    formatAsRGBA: true,
  })
  return {
    data: new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.length),
    width: img.width,
    height: img.height,
  }
}

let dataset: BenchSummary['dataset']
const frames: BenchFrame[] = []
switch (args.dataset) {
  case 'smartdoc': {
    if (!args.smartdoc) fail('--dataset smartdoc needs --smartdoc <dir>')
    dataset = 'smartdoc15-ch1'
    for await (const f of loadSmartDoc(resolve(args.smartdoc), every)) {
      frames.push({ ...f, pixels: () => readJpeg(f.path) })
    }
    break
  }
  case 'synthetic': {
    dataset = 'synthetic'
    const add = (first: number, count: number, kind: 'page' | 'empty') => {
      for (let seed = first; seed < first + count; seed += every) {
        // The quad and parameters without the pixels; `renderScene` draws the same scene.
        const { quad, params } = drawScene(seed, kind)
        frames.push({
          id: `${kind}/${String(seed).padStart(4, '0')}`,
          background: params.background,
          gt: quad,
          // The JI reference: the page's own rectangle at a height of 1000.
          docW: quad ? 1000 / params.aspect : 0,
          docH: 1000,
          pixels: async () => renderScene(seed, kind).pixels,
        })
      }
    }
    add(PAGE_SEEDS.first, PAGE_SEEDS.count, 'page')
    add(EMPTY_SEEDS.first, EMPTY_SEEDS.count, 'empty')
    break
  }
  default:
    fail(`unknown --dataset '${args.dataset ?? ''}'`)
}

console.log(`${manifest.id} on ${dataset}, every ${every}: ${frames.length} frames`)
console.log(`Training data of ${manifest.id}: ${manifest.trainingData}`)
if (dataset === 'smartdoc15-ch1' && /smartdoc/i.test(manifest.trainingData)) {
  console.log(
    'Note: this model lists SmartDoc in its training data, so these frames may overlap its training set.',
  )
}

const fmt = (v: number | null | undefined, digits = 4) =>
  v === null || v === undefined || !Number.isFinite(v) ? '' : v.toFixed(digits)

const rows: string[] = [
  'id,background,found,confidence,ji,cornerErrPct,coverage,brightness,sharpness,glare,inferMs',
]
const scores: FrameScore[] = []
const started = performance.now()
let errors = 0
for (const frame of frames) {
  const img = await frame.pixels()
  const r = await pipeline.detect(img)
  if (r.error) {
    errors++
    console.error(`${frame.id}: ${r.error}`)
  }
  const pred: Quad4 | null = r.quad
    ? (r.quad.map((p) => ({ x: p.x * img.width, y: p.y * img.height })) as unknown as Quad4)
    : null
  const ji = frame.gt ? jaccardSmartDoc(pred, frame.gt, frame.docW, frame.docH) : null
  const err = frame.gt && pred ? cornerErrorPct(pred, frame.gt, img.width, img.height) : null
  scores.push({
    background: frame.background,
    hasDocument: frame.gt !== null,
    found: r.found,
    ji,
    cornerErrPct: err,
  })
  rows.push(
    [
      frame.id,
      frame.background,
      r.found ? 1 : 0,
      fmt(r.confidence),
      fmt(ji),
      fmt(err),
      fmt(r.metrics?.coverage),
      fmt(r.photo.brightness),
      fmt(r.photo.sharpness, 1),
      fmt(r.photo.glare),
      fmt(r.timings.inferMs, 1),
    ].join(','),
  )
  if (scores.length % 500 === 0) {
    const s = (performance.now() - started) / 1000
    const so = aggregate(scores)
    console.log(
      `${scores.length}/${frames.length}  ${(scores.length / s).toFixed(1)} frames/s  meanJI ${fmt(so.meanJI)}`,
    )
  }
}
const seconds = (performance.now() - started) / 1000

const outDir = resolve(args.out)
mkdirSync(outDir, { recursive: true })
const csvPath = join(outDir, `${manifest.id}-${dataset}.csv.gz`)
writeFileSync(csvPath, gzipSync(`${rows.join('\n')}\n`))

const round = (v: number) => (Number.isFinite(v) ? Number(v.toFixed(6)) : Number.NaN)
const a = aggregate(scores)
const summary: BenchSummary = {
  provider: manifest.id,
  modelSha256: manifest.sha256,
  dataset,
  every,
  frames: a.frames,
  found: a.found,
  meanJI: round(a.meanJI),
  meanJIByBackground: Object.fromEntries(
    Object.entries(a.meanJIByBackground).map(([k, v]) => [k, round(v)]),
  ),
  cornerErrPct: { p50: round(a.cornerErrPct.p50), p95: round(a.cornerErrPct.p95) },
  falsePositiveRate: a.falsePositiveRate === null ? null : round(a.falsePositiveRate),
  trainingData: manifest.trainingData,
  runtime: RUNTIME,
  date: new Date().toISOString().slice(0, 10),
}
const resultsDir = new URL('../results/', import.meta.url)
mkdirSync(resultsDir, { recursive: true })
const summaryPath = new URL(`${manifest.id}-${dataset}.json`, resultsDir)
writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`)

console.log(JSON.stringify(summary, null, 2))
console.log(
  `${scores.length} frames in ${(seconds / 60).toFixed(1)} min (${(scores.length / seconds).toFixed(2)} frames/s)${errors ? `, ${errors} errors` : ''}`,
)
console.log(`Per-frame CSV: ${csvPath}`)
if (errors > 0) process.exit(1)
