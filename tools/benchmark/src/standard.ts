// The benchmark's standard run: the same 1,000 pictures for every model, a fixed part of five public
// photo sets (sources.ts) and of the synthetic set. `run.ts` starts it when no `--dataset` is given.
//
//   bun run bench                            # every model package whose file is there
//   bun run bench --provider <package dir>   # one model
//   bun run bench --full                     # every picture of the sets, not only the 1,000
//   bun run bench --set rwmd                 # one set; prints, and leaves the results as they are
//
// The pictures are shared out over several processes: each one opens or draws a picture once and gives
// it to every model.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cornerErrorPct, jaccardSmartDoc, percentile, type Quad4 } from './metrics'
import { type BenchPipeline, createBenchPipeline, type Pixels, RUNTIME } from './pipeline'
import { readPicture } from './pictures'
import { characterErrorRate, createReader, READABLE_CER, tesseractVersion } from './reading'
import {
  type Entry,
  fetchPictures,
  loadEntries,
  picturesDir,
  readFile,
  type Source,
  SOURCES,
  truths,
} from './sources'
import { EMPTY_SEEDS, PAGE_SEEDS, renderScene } from './synthetic'

/** The parts of the run: the photo sets, and the synthetic scenes with and without a page. */
export type Part = Source | 'synthetic' | 'synthetic-empty'

/** The least JI of a page that counts as right: the user can keep it as it is. */
export const RIGHT_JI = 0.9

/** Seeds of the synthetic scenes in the standard run: one page in 5, one empty scene in 4. */
export const SYNTHETIC_EVERY = { page: 5, empty: 4 } as const

/** A picture to measure: one of the photo sets', or a synthetic scene by its seed. */
export type Item =
  { part: Source; entry: Entry } | { part: 'synthetic' | 'synthetic-empty'; seed: number }

/** What one model did with one picture. */
export interface Score {
  part: Part
  id: string
  model: string
  found: boolean
  /** Jaccard index against the page, 0 when nothing was found; null when there are no corners. */
  ji: number | null
  /** Mean corner distance, % of the diagonal; null without a quad or without corners to compare. */
  cornerErrPct: number | null
  /** Character error rate of the straightened page; null without a quad or a text to compare. */
  cer: number | null
}

/** What one model did on one part. The fields a part has no use for are absent. */
export interface StandardPart {
  pictures: number
  /** Pictures where a page was reported: for the parts with no document, false positives. */
  found: number
  /** Pages with a JI of `RIGHT_JI` or more. */
  right?: number
  /** Mean JI, a missed page counting 0. */
  meanJI?: number
  /** Percentiles over the pages found, % of the picture's diagonal. */
  cornerErrPct?: { p50: number; p95: number }
  /** Pages read with a character error rate of `READABLE_CER` or less. */
  readable?: number
}

/** The committed result of one model: `results/<provider>-standard.json` (or `-full`). */
export interface StandardSummary {
  provider: string
  modelSha256: string
  scope: 'standard' | 'full'
  pictures: number
  parts: Partial<Record<Part, StandardPart>>
  trainingData: string
  runtime: string
  /** The version that read the pages; its errors are only comparable within one version. */
  tesseract: string
  date: string
}

/** The pictures of a run, in a fixed order: `entries` (`loadEntries(full)`) and the scenes. */
export function itemsOf(
  entries: readonly Entry[],
  full: boolean,
  only: readonly Part[] = [],
): Item[] {
  const every = full ? { page: 1, empty: 1 } : SYNTHETIC_EVERY
  const seeds = (from: { first: number; count: number }, step: number) =>
    Array.from({ length: Math.ceil(from.count / step) }, (_, i) => from.first + i * step)
  const items: Item[] = [
    ...entries.map((entry) => ({ part: entry.source, entry })),
    ...seeds(PAGE_SEEDS, every.page).map((seed) => ({ part: 'synthetic' as const, seed })),
    ...seeds(EMPTY_SEEDS, every.empty).map((seed) => ({ part: 'synthetic-empty' as const, seed })),
  ]
  return only.length > 0 ? items.filter((i) => only.includes(i.part)) : items
}

/** Sums up the scores of one model on one part. */
export function summarizePart(scores: readonly Score[]): StandardPart {
  const round = (v: number) => Number(v.toFixed(4))
  const found = scores.filter((s) => s.found).length
  const ji = scores.flatMap((s) => (s.ji === null ? [] : [s.ji]))
  const err = scores.flatMap((s) => (s.cornerErrPct === null ? [] : [s.cornerErrPct]))
  const cer = scores.flatMap((s) => (s.cer === null ? [] : [s.cer]))
  return {
    pictures: scores.length,
    found,
    ...(ji.length > 0 && {
      right: ji.filter((v) => v >= RIGHT_JI).length,
      meanJI: round(ji.reduce((a, b) => a + b, 0) / ji.length),
    }),
    ...(err.length > 0 && {
      cornerErrPct: { p50: round(percentile(err, 50)), p95: round(percentile(err, 95)) },
    }),
    ...(scores.some((s) => s.part === 'smartdoc15-ch2') && {
      readable: cer.filter((v) => v <= READABLE_CER).length,
    }),
  }
}

/** Runs every model on the pictures of `items`, one after another. */
async function measure(
  items: readonly Item[],
  packages: readonly string[],
  cache: string,
  report: (scores: Score[]) => void,
): Promise<void> {
  const models: BenchPipeline[] = []
  for (const dir of packages) models.push(await createBenchPipeline(...modelFiles(dir)))
  const first = models[0]
  if (!first) throw new Error('no model to run')
  const truthOf = truths(cache)
  const reader = await createReader(first.manifest)
  try {
    for (const item of items) {
      let pixels: Pixels
      let quad: Quad4 | null
      let text: string | null = null
      // JI is taken in the page's own rectangle; it is a ratio of areas, so its proportions cancel out
      // and a square stands for a page whose size is not known.
      if ('seed' in item) {
        const scene = renderScene(item.seed, item.part === 'synthetic' ? 'page' : 'empty')
        pixels = scene.pixels
        quad = scene.quad
      } else {
        const picture = readPicture(readFile(item.entry, cache))
        pixels = picture.pixels
        const truth = truthOf(item.entry)
        text = truth.text
        const k = picture.scale
        quad =
          truth.quad && (truth.quad.map((p) => ({ x: p.x * k, y: p.y * k })) as unknown as Quad4)
      }
      const id = 'seed' in item ? String(item.seed) : item.entry.name
      const scores: Score[] = []
      for (const model of models) {
        const r = await model.detect(pixels)
        if (r.error) throw new Error(`${model.manifest.id}, ${item.part}/${id}: ${r.error}`)
        const pred = r.quad?.map((p) => ({ x: p.x * pixels.width, y: p.y * pixels.height })) as
          Quad4 | undefined
        scores.push({
          part: item.part,
          id,
          model: model.manifest.id,
          found: r.found,
          ji: quad ? jaccardSmartDoc(pred ?? null, quad, 1, 1) : null,
          cornerErrPct:
            quad && pred ? cornerErrorPct(pred, quad, pixels.width, pixels.height) : null,
          cer:
            text !== null && r.quad ? characterErrorRate(reader.read(pixels, r.quad), text) : null,
        })
      }
      report(scores)
      // Lets the process see that the one that started it is gone: nothing else here waits for events.
      await new Promise((next) => setImmediate(next))
    }
  } finally {
    reader.close()
  }
}

/** The manifest and the model file of a package folder. */
function modelFiles(dir: string): [manifest: string, model: string] {
  const manifest = join(dir, 'manifest.json')
  const { file } = JSON.parse(readFileSync(manifest, 'utf8')) as { file: string }
  return [manifest, join(dir, file)]
}

/** The model packages of the repository whose model file has been fetched. */
function fetchedPackages(): string[] {
  const root = fileURLToPath(new URL('../../../packages/models/', import.meta.url))
  const all = readdirSync(root).map((name) => join(root, name))
  const ready = all.filter((dir) => existsSync(modelFiles(dir)[1]))
  for (const dir of all.filter((d) => !ready.includes(d))) {
    console.log(`${dir}: no model file, left out (bun run model:fetch ${dir})`)
  }
  return ready
}

/** Options of the standard run, as the command line gives them. */
export interface StandardOptions {
  /** Model package folders; every fetched one of the repository when empty. */
  readonly providers: readonly string[]
  readonly full: boolean
  /** Only these parts; all when empty. */
  readonly parts: readonly string[]
  /** Processes; by default the processors but four, so the computer stays usable, at most eight. */
  readonly jobs?: number
}

/** The work of one process, sent by the one that started it. */
interface Job {
  items: Item[]
  packages: string[]
  cache: string
}

/** The parts the options name, checked. */
function partsOf(options: Pick<StandardOptions, 'parts'>): Part[] {
  const known: readonly string[] = [...Object.keys(SOURCES), 'synthetic', 'synthetic-empty']
  const wrong = options.parts.find((p) => !known.includes(p))
  if (wrong) throw new Error(`unknown --set '${wrong}'; there are ${known.join(', ')}`)
  return options.parts as Part[]
}

/** Downloads the pictures of a run without running it (`bun run bench:fetch`). */
export async function fetchStandard(
  options: Pick<StandardOptions, 'full' | 'parts'>,
): Promise<void> {
  const items = itemsOf(loadEntries(options.full), options.full, partsOf(options))
  await fetchPictures(
    items.flatMap((i) => ('entry' in i ? [i.entry] : [])),
    picturesDir(),
  )
  console.log(`The pictures are in ${picturesDir()}`)
}

/** Runs the standard benchmark, prints it and, when it is complete, writes the results. */
export async function runStandard(options: StandardOptions): Promise<void> {
  const items = itemsOf(loadEntries(options.full), options.full, partsOf(options))
  const packages =
    options.providers.length > 0
      ? [...new Set(options.providers.map((d) => resolve(d)))]
      : fetchedPackages()
  const tesseract = tesseractVersion()
  if (!tesseract && items.some((i) => i.part === 'smartdoc15-ch2')) {
    throw new Error(
      'smartdoc15-ch2 needs Tesseract (brew install tesseract, apt-get install tesseract-ocr), or choose other sets with --set',
    )
  }
  const cache = picturesDir()
  await fetchStandard(options)

  const jobs = Math.min(
    items.length,
    options.jobs ?? Math.max(1, Math.min(8, availableParallelism() - 4)),
  )
  console.log(`${items.length} pictures, ${packages.length} models, ${jobs} processes`)
  const started = performance.now()
  const scores: Score[] = []
  let printed = 0
  const children: Bun.Subprocess[] = []
  const share = async (i: number) => {
    // Dealt out one by one: neighbors in the list take alike long.
    const job: Job = { items: items.filter((_, k) => k % jobs === i), packages, cache }
    let done = false
    const child = Bun.spawn([process.execPath, fileURLToPath(import.meta.url)], {
      stdout: 'inherit',
      stderr: 'inherit',
      ipc(message: Score[] | 'done', from) {
        if (message === 'done') {
          // Every score before this message has arrived: the process may end now.
          done = true
          from.disconnect()
          return
        }
        scores.push(...message)
        const measured = scores.length / packages.length
        if (measured - printed >= 100) {
          printed = Math.floor(measured / 100) * 100
          console.log(`${printed}/${items.length}`)
        }
      },
    })
    children.push(child)
    child.send(job)
    await child.exited
    if (!done) throw new Error(`process ${i + 1} of ${jobs} failed`)
  }
  try {
    await Promise.all(Array.from({ length: jobs }, (_, i) => share(i)))
  } catch (e) {
    // One failure ends the run: the others would go on for minutes for nothing.
    for (const child of children) child.kill()
    throw e
  }
  const expected = items.length * packages.length
  if (scores.length !== expected) throw new Error(`${scores.length} scores instead of ${expected}`)
  const seconds = (performance.now() - started) / 1000

  // The order of arrival depends on the processes.
  scores.sort((a, b) => a.part.localeCompare(b.part) || a.id.localeCompare(b.id))
  const scope = options.full ? 'full' : 'standard'
  // A run of some of the sets only prints: it would replace the scores of a complete one.
  const complete = options.parts.length === 0
  const csv = join(cache, `${scope}.csv`)
  mkdirSync(cache, { recursive: true })
  if (complete)
    writeFileSync(
      csv,
      `part,id,model,found,ji,cornerErrPct,cer\n${scores
        .map((s) =>
          [s.part, s.id, s.model, s.found ? 1 : 0, s.ji, s.cornerErrPct, s.cer]
            .map((v) => (typeof v === 'number' ? Number(v.toFixed(5)) : (v ?? '')))
            .join(','),
        )
        .join('\n')}\n`,
    )
  for (const dir of packages) {
    const manifest = JSON.parse(readFileSync(modelFiles(dir)[0], 'utf8'))
    const own = scores.filter((s) => s.model === manifest.id)
    const parts = Object.fromEntries(
      [...new Set(items.map((i) => i.part))].map((part) => [
        part,
        summarizePart(own.filter((s) => s.part === part)),
      ]),
    )
    const summary: StandardSummary = {
      provider: manifest.id,
      modelSha256: manifest.sha256,
      scope,
      pictures: items.length,
      parts,
      trainingData: manifest.trainingData,
      runtime: RUNTIME,
      tesseract: tesseract ?? 'not used',
      date: new Date().toISOString().slice(0, 10),
    }
    console.log(manifest.id)
    console.table(parts)
    if (complete) {
      const file = new URL(`../results/${manifest.id}-${scope}.json`, import.meta.url)
      writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`)
    }
  }
  console.log(`${items.length} pictures in ${Math.round(seconds)} s`)
  if (complete) console.log(`Every score: ${csv}`)
}

// A process `runStandard` started: it gets its share of the pictures and sends back the scores.
if (import.meta.main) {
  // The channel closes when the other side has every score, or when it is gone: nothing left to do.
  process.once('disconnect', () => process.exit(0))
  process.once('message', async (job: Job) => {
    try {
      await measure(job.items, job.packages, job.cache, (scores) => process.send?.(scores))
      process.send?.('done')
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e))
      process.exit(1)
    }
  })
}
