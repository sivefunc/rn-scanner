// The benchmark CLI. Without `--dataset` it is the standard run (standard.ts): 1,000 pictures of
// several public sets for every model. With it, one provider (a model package) runs over one whole
// dataset; it writes one row per frame to `<out>/<provider>-<dataset>.csv.gz` and the summary to
// `tools/benchmark/results/<provider>-<dataset>.json`. See tools/benchmark/README.md.
//
//   bun run bench [--provider packages/models/docaligner-fastvit-t8] [--full] [--set rwmd]
//   bun run bench --provider packages/models/docaligner-fastvit-t8 --dataset smartdoc \
//     --smartdoc <dir> [--every N] --out <dir>
//   bun run bench --provider packages/models/docaligner-fastvit-t8 --dataset synthetic \
//     [--every N] --out <dir>
//   bun run bench --provider packages/models/docaligner-fastvit-t8 --dataset sizes|cut --out <dir>

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import jpeg from 'jpeg-js'
import {
  aggregate,
  aggregateGroups,
  cornerErrorPct,
  type FrameScore,
  type GroupAggregate,
  jaccardSmartDoc,
  type Quad4,
} from './metrics'
import { createBenchPipeline, type Pixels, RUNTIME } from './pipeline'
import { loadSmartDoc } from './smartdoc'
import { fetchStandard, runStandard } from './standard'
import { cutFrames, renderSweepFrame, sizesFrames, visibleShare } from './sweeps'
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
  /** Group of the `sizes` and `cut` datasets (see sweeps.ts); empty for the others. */
  readonly group: string
  /** Share of the page's area inside the frame (the `cut` dataset); null for the others. */
  readonly visible: number | null
  pixels(): Promise<Pixels>
}

/** The committed summary of one run. */
export interface BenchSummary {
  provider: string
  modelSha256: string
  dataset: 'smartdoc15-ch1' | 'synthetic' | 'sizes' | 'cut'
  every: number
  frames: number
  found: number
  meanJI: number
  meanJIByBackground: Record<string, number>
  /** Percentiles over the frames with a document and a quad; null when there is none. */
  cornerErrPct: { p50: number | null; p95: number | null }
  falsePositiveRate: number | null
  /**
   * `sizes` and `cut` only: per group (`<pose> <size>` or `<cut share> <size>`), its frames, how
   * many were found and their mean JI; for `cut` also the mean share of the page inside the frame.
   */
  groups?: Record<string, GroupAggregate & { meanVisibleShare?: number }>
  trainingData: string
  runtime: string
  date: string
}

const USAGE = `Usage:
  bun run bench:fetch [--full] [--set <name>]...
  bun run bench [--provider <model package dir>]... [--full] [--set <name>]... [--jobs N]
  bun run bench --provider <model package dir> --dataset smartdoc --smartdoc <dir> [--every N] --out <dir>
  bun run bench --provider <model package dir> --dataset synthetic [--every N] --out <dir>
  bun run bench --provider <model package dir> --dataset sizes|cut --out <dir>`

const { values: args } = parseArgs({
  options: {
    provider: { type: 'string', multiple: true, default: [] },
    fetch: { type: 'boolean', default: false },
    full: { type: 'boolean', default: false },
    set: { type: 'string', multiple: true, default: [] },
    jobs: { type: 'string' },
    dataset: { type: 'string' },
    smartdoc: { type: 'string' },
    every: { type: 'string' },
    out: { type: 'string' },
  },
})

function fail(message: string): never {
  console.error(`${message}\n${USAGE}`)
  process.exit(2)
}

// Options of the other mode are refused: ignored, they would start a run nobody asked for. An empty
// value counts as given: it is what an unset shell variable leaves.
const one = args.dataset !== undefined
const others = one
  ? (['fetch', 'full', 'set', 'jobs'] as const)
  : (['smartdoc', 'every', 'out'] as const)
const misplaced = others.find((name) => {
  const value = args[name]
  return Array.isArray(value) ? value.length > 0 : value !== undefined && value !== false
})
if (misplaced) fail(`--${misplaced} does not go ${one ? 'with' : 'without'} --dataset`)
if (args.provider.includes('') || args.set.includes('')) fail('--provider and --set need a value')
if (args.fetch && args.provider.length > 0) fail('--fetch downloads the pictures of every model')

if (!one) {
  const jobs = args.jobs === undefined ? undefined : Number(args.jobs)
  if (jobs !== undefined && !(Number.isInteger(jobs) && jobs > 0)) fail('--jobs must be positive')
  try {
    if (args.fetch) {
      await fetchStandard({ full: args.full, parts: args.set })
      process.exit(0)
    }
    await runStandard({
      providers: args.provider,
      full: args.full,
      parts: args.set,
      ...(jobs && { jobs }),
    })
    process.exit(0)
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e))
  }
}
const [provider] = args.provider
if (!provider || args.provider.length > 1 || !args.out)
  fail('--dataset needs one --provider and --out')
const every = Number(args.every ?? 1)
if (!Number.isInteger(every) || every < 1) fail('--every must be a positive integer')

const providerDir = resolve(provider)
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
      frames.push({ ...f, group: '', visible: null, pixels: () => readJpeg(f.path) })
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
          group: '',
          visible: null,
          pixels: async () => renderScene(seed, kind).pixels,
        })
      }
    }
    add(PAGE_SEEDS.first, PAGE_SEEDS.count, 'page')
    add(EMPTY_SEEDS.first, EMPTY_SEEDS.count, 'empty')
    break
  }
  case 'sizes':
  case 'cut': {
    if (every !== 1) fail(`--dataset ${args.dataset} has no --every`)
    dataset = args.dataset
    for (const f of dataset === 'sizes' ? sizesFrames() : cutFrames()) {
      frames.push({
        id: f.id,
        background: f.params.background,
        gt: f.quad,
        // The JI reference: the whole page's rectangle at a height of 1000, also when part of it
        // is outside the frame.
        docW: 1000 / f.params.aspect,
        docH: 1000,
        group: f.group,
        visible: dataset === 'cut' ? visibleShare(f.quad) : null,
        pixels: async () => renderSweepFrame(f),
      })
    }
    break
  }
  default:
    fail(`unknown --dataset '${args.dataset ?? ''}'`)
}

// Nothing to measure would give a summary of empty means, written over the last one.
if (frames.length === 0) fail(`--dataset ${dataset}: no frames to measure`)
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
const scores: (FrameScore & { group: string })[] = []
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
    group: frame.group,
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
/** `v` rounded, or null when it is not a number (a percentile of no values). */
const roundOrNull = (v: number) => (Number.isFinite(v) ? round(v) : null)

/** The `groups` of the summary, rounded; with the mean visible share for `cut`. */
function summarizeGroups(): NonNullable<BenchSummary['groups']> {
  const out: NonNullable<BenchSummary['groups']> = {}
  for (const [k, g] of Object.entries(aggregateGroups(scores))) {
    const visible = frames.filter((f) => f.group === k && f.visible !== null)
    out[k] = { frames: g.frames, found: g.found, meanJI: round(g.meanJI) }
    if (visible.length > 0) {
      const mean = visible.reduce((s, f) => s + (f.visible ?? 0), 0) / visible.length
      out[k].meanVisibleShare = round(mean)
    }
  }
  return out
}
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
  cornerErrPct: { p50: roundOrNull(a.cornerErrPct.p50), p95: roundOrNull(a.cornerErrPct.p95) },
  falsePositiveRate: a.falsePositiveRate === null ? null : round(a.falsePositiveRate),
  ...(dataset === 'sizes' || dataset === 'cut' ? { groups: summarizeGroups() } : {}),
  trainingData: manifest.trainingData,
  runtime: RUNTIME,
  date: new Date().toISOString().slice(0, 10),
}
// A run with failed frames counts them as misses: its summary is printed, but the committed one
// is left as it was. The per-frame CSV above is kept for the diagnosis.
if (errors === 0) {
  const resultsDir = new URL('../results/', import.meta.url)
  mkdirSync(resultsDir, { recursive: true })
  const summaryPath = new URL(`${manifest.id}-${dataset}.json`, resultsDir)
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`)
}

console.log(JSON.stringify(summary, null, 2))
console.log(
  `${scores.length} frames in ${(seconds / 60).toFixed(1)} min (${(scores.length / seconds).toFixed(2)} frames/s)${errors ? `, ${errors} errors` : ''}`,
)
console.log(`Per-frame CSV: ${csvPath}`)
if (errors > 0) {
  console.error(`${errors} frames failed: tools/benchmark/results/ was not updated`)
  process.exit(1)
}
