// model:check: whether a model package is ready for a pull request. One line per check, exit code
// 0 only when every check that ran passed. See docs/ADDING-A-MODEL.md.
//
//   bun run model:check <model package dir> [--smartdoc <dir> [--every N]]
//
// The checks, in order (a failure of 1 to 3 skips the rest):
//   1. manifest  the manifest parses (license, sha256 and url included)
//   2. sha256    the model file is there and its sha256 is the manifest's
//   3. model     ONNX Runtime Web loads it; tensor names and shapes match the manifest
//   4. smoke     50 easy synthetic pages: median corner error at most 5 % of the diagonal, each
//                corner against the annotated corner at its place (`cornerErrorByPlacePct`), so
//                corners read from another corner fail
//   5. empty     50 synthetic scenes with no page: at most 20 % found
//   6. smartdoc  with --smartdoc, the benchmark on SmartDoc and the synthetic set (summaries
//                written to tools/benchmark/results/)
//
// When the smoke fails, the same pages are also read with the input's channel order swapped and
// with the corners in the opposite order. One of those is named as the likely mistake only when it
// reads clearly better than the manifest (`diagnoseSmoke`); otherwise the line says it could not
// tell. Measured on DocAligner FastViT-T8, a wrong channel order barely changes the smoke (see
// docs/ADDING-A-MODEL.md), so a pass does not prove the channel order right.

import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { type ModelManifest, parseManifest } from 'rn-scanner/src/manifest'
import { cornerErrorByPlacePct, type Quad4 } from './metrics'
import { type BenchPipeline, loadBenchPipeline } from './pipeline'
import { drawScene, EMPTY_SEEDS, HEIGHT, renderScene, WIDTH } from './synthetic'

/** Scenes in each of the smoke and the empty-scene checks. */
export const SCENES = 50
/**
 * Highest median corner error of the smoke, in % of the image diagonal. The smoke catches a wrongly
 * filled manifest, not a less precise model: a swapped channel order or corner order gives about
 * 10 % or no page found, while a correctly set up model that is less precise than the default
 * (DocAligner PReg-LC050-XAtt, 4.4 %) passes. Accuracy is compared on SmartDoc, in the providers matrix.
 */
export const SMOKE_LIMIT_PCT = 5
/**
 * Highest share of the empty scenes where a quad may be found. Like the smoke, it catches a broken
 * setup rather than ranking models: DocAligner PReg-LC050-XAtt, set up as its authors do, finds one in 12 %.
 * The false-positive rate of each model is compared in the providers matrix.
 */
export const EMPTY_LIMIT = 0.2

/** One page of the smoke: its corner error, or null when the detector found no quad. */
export interface SmokeCase {
  /** Corner error in % of the image diagonal (`cornerErrorByPlacePct`); null when nothing was found. */
  readonly cornerErrPct: number | null
}

/** The smoke's result for one reading of the model (the manifest's, or a variant of it). */
export interface SmokeVerdict {
  /** Whether `medianCornerErrPct` is at most `SMOKE_LIMIT_PCT`. */
  readonly pass: boolean
  /**
   * Median corner error over the pages, in % of the image diagonal, a page with no quad counting
   * as an infinite error: `Infinity` when half the pages or more have no quad, NaN when there are
   * no pages (which fails).
   */
  readonly medianCornerErrPct: number
  /** Pages where a quad was found. */
  readonly found: number
}

/** The smoke's verdict on a list of pages: the median corner error must be at most `SMOKE_LIMIT_PCT`. */
export function checkSmoke(results: readonly SmokeCase[]): SmokeVerdict {
  const errors = results
    .map((r) => r.cornerErrPct ?? Number.POSITIVE_INFINITY)
    .sort((a, b) => a - b)
  const n = errors.length
  const mid = Math.floor(n / 2)
  const median =
    n === 0
      ? Number.NaN
      : n % 2 === 1
        ? (errors[mid] as number)
        : ((errors[mid - 1] as number) + (errors[mid] as number)) / 2
  return {
    pass: median <= SMOKE_LIMIT_PCT,
    medianCornerErrPct: median,
    found: results.filter((r) => r.cornerErrPct !== null).length,
  }
}

/**
 * How many more pages (of `SCENES`) a variant must find than the manifest's reading to count as
 * clearly better. On DocAligner FastViT-T8 the right and the swapped channel order differ by 4
 * pages (34 and 30 of 50), so a smaller margin would name a field that is not wrong.
 */
export const CLEARLY_MORE_FOUND = 10

/** Which manifest mistake the smoke points to: `diagnoseSmoke`'s answer. */
export type SmokeDiagnosis = 'channels' | 'corner-order' | null

/**
 * Names the likely mistake when the smoke fails: the variant (swapped channel order, or corners
 * read in the opposite order) that reads clearly better than the manifest, that is finds at least
 * `CLEARLY_MORE_FOUND` more pages and has a lower median corner error. When both do, the one with
 * the lower median. Null when neither does: the smoke cannot tell which field is wrong.
 */
export function diagnoseSmoke(
  manifest: SmokeVerdict,
  swappedChannels: SmokeVerdict,
  reversedCorners: SmokeVerdict,
): SmokeDiagnosis {
  const better = (v: SmokeVerdict) =>
    v.found >= manifest.found + CLEARLY_MORE_FOUND &&
    v.medianCornerErrPct < manifest.medianCornerErrPct
  const channels = better(swappedChannels)
  const corners = better(reversedCorners)
  if (channels && corners) {
    return reversedCorners.medianCornerErrPct < swappedChannels.medianCornerErrPct
      ? 'corner-order'
      : 'channels'
  }
  return channels ? 'channels' : corners ? 'corner-order' : null
}

/**
 * Seeds of the first `count` easy pages of the synthetic generator, from seed 0: the page covers
 * at least 40 % of the frame, is tilted at most 10 degrees and blurred with a sigma of at most
 * 1 px. About one seed in sixty qualifies, so the seeds go past the benchmark's page range; a
 * page seed outside that range is still a valid scene.
 */
export function easySeeds(count: number): number[] {
  const seeds: number[] = []
  for (let seed = 0; seeds.length < count; seed++) {
    const p = drawScene(seed, 'page').params
    // Rotations near 45° + k·90° leave two corners about as near the image's top left, so the
    // corner error by place (TL = smallest x + y) would depend on which of the two a model picks.
    const offDiagonal = Math.abs((((p.rotationDeg % 90) + 90) % 90) - 45) >= 15
    if (p.coverage >= 0.4 && p.tiltDeg <= 10 && p.blurSigma <= 1 && offDiagonal) seeds.push(seed)
  }
  return seeds
}

/** The quad of a result in pixels of the synthetic frame, or null. */
function toPixels(quad: readonly { x: number; y: number }[] | null): Quad4 | null {
  return quad ? (quad.map((p) => ({ x: p.x * WIDTH, y: p.y * HEIGHT })) as unknown as Quad4) : null
}

/** Options of `checkModelPackage`. */
export interface CheckOptions {
  /** SmartDoc 2015 frames (see tools/benchmark/README.md): runs check 6. */
  readonly smartdoc?: string
  /** Keep one frame in N in check 6. Default 1. */
  readonly every?: number
  /** Where each line goes. Default `console.log`. */
  readonly log?: (line: string) => void
}

/** The outputs the pipeline reads, quoted: `'heatmap'`, or `'points' and 'has_obj'`. */
const outputList = (m: ModelManifest) =>
  [
    m.output.name,
    ...(m.output.kind === 'coords' && m.output.presence ? [m.output.presence.name] : []),
  ]
    .map((n) => `'${n}'`)
    .join(' and ')

const fmtPct = (v: number) => (Number.isFinite(v) ? `${v.toFixed(2)} %` : 'none')

/**
 * Runs the checks on the model package in `dir` and logs one line per check.
 *
 * @returns true when every check that ran passed (check 6 is skipped without `smartdoc`).
 */
export async function checkModelPackage(dir: string, options: CheckOptions = {}): Promise<boolean> {
  const log = options.log ?? console.log
  const line = (pass: boolean | null, n: number, name: string, detail: string) =>
    log(`${pass === null ? 'skip' : pass ? 'ok  ' : 'FAIL'}  ${n} ${name.padEnd(8)}  ${detail}`)
  const skipRest = (from: number, reason: string) => {
    const names = ['manifest', 'sha256', 'model', 'smoke', 'empty', 'smartdoc']
    for (let n = from; n <= 6; n++) line(null, n, names[n - 1] as string, reason)
  }

  // 1. The manifest.
  let manifest: ModelManifest
  try {
    manifest = parseManifest(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')))
  } catch (e) {
    line(false, 1, 'manifest', e instanceof Error ? e.message : String(e))
    skipRest(2, 'the manifest is not valid')
    return false
  }
  line(true, 1, 'manifest', `${manifest.id} ${manifest.version}, output ${manifest.output.kind}`)

  // 2. The file and its hash.
  const modelPath = join(dir, manifest.file)
  if (!existsSync(modelPath)) {
    line(false, 2, 'sha256', `${manifest.file} is missing (run \`bun run model:fetch ${dir}\`)`)
    skipRest(3, 'no model file')
    return false
  }
  const bytes = new Uint8Array(readFileSync(modelPath))
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== manifest.sha256) {
    line(
      false,
      2,
      'sha256',
      `${manifest.file} has ${sha256}, the manifest gives ${manifest.sha256}`,
    )
    skipRest(3, 'the file is not the one the manifest names')
    return false
  }
  line(true, 2, 'sha256', `${manifest.file} matches`)

  // 3. Loading, tensor names and shapes.
  let pipeline: BenchPipeline
  try {
    pipeline = await loadBenchPipeline(manifest, bytes)
  } catch (e) {
    line(false, 3, 'model', e instanceof Error ? e.message : String(e))
    skipRest(4, 'the model does not load with this manifest')
    return false
  }
  const { input, output } = manifest
  line(
    true,
    3,
    'model',
    `loads in onnxruntime-web; '${input.name}' and ${outputList(manifest)} have the manifest's shapes`,
  )

  // 4. Smoke, with the two likely mistakes tried on the same pages.
  const swapped: ModelManifest = {
    ...manifest,
    input: { ...input, channels: input.channels === 'RGB' ? 'BGR' : 'RGB' },
  }
  const variants = [
    pipeline,
    await loadBenchPipeline(swapped, bytes),
    await loadBenchPipeline(manifest, bytes, { reverseCorners: true }),
  ]
  const cases: SmokeCase[][] = variants.map(() => [])
  for (const seed of easySeeds(SCENES)) {
    const scene = renderScene(seed, 'page')
    const gt = scene.quad as Quad4
    for (const [i, variant] of variants.entries()) {
      const pred = toPixels((await variant.detect(scene.pixels)).quad)
      cases[i]?.push({
        cornerErrPct: pred ? cornerErrorByPlacePct(pred, gt, WIDTH, HEIGHT) : null,
      })
    }
  }
  const [smoke, withSwapped, withReversed] = cases.map((c) => checkSmoke(c)) as [
    SmokeVerdict,
    SmokeVerdict,
    SmokeVerdict,
  ]
  const reading = (v: SmokeVerdict) =>
    `${v.found} of ${SCENES} found, median ${fmtPct(v.medianCornerErrPct)}`
  const smokeDetail = `${
    Number.isFinite(smoke.medianCornerErrPct)
      ? `median corner error ${fmtPct(smoke.medianCornerErrPct)} of the diagonal`
      : 'no median corner error (no quad on half the pages or more)'
  } (limit ${SMOKE_LIMIT_PCT} %), ${smoke.found} of ${SCENES} easy pages found`
  let diagnosis = ''
  if (!smoke.pass) {
    switch (diagnoseSmoke(smoke, withSwapped, withReversed)) {
      case 'channels':
        diagnosis = `. input.channels is probably wrong: read as '${swapped.input.channels}', ${reading(withSwapped)}`
        break
      case 'corner-order':
        diagnosis = `. The model's corners probably come in the opposite order (TL, BL, BR, TR): read that way, ${reading(withReversed)}. ${
          output.kind === 'coords'
            ? 'Compare output.order with the upstream postprocessing'
            : 'No manifest field sets the order of heatmap channels; the output must give TL, TR, BR, BL'
        }`
        break
      default:
        diagnosis = `. Could not tell which field is wrong: neither the swapped channel order (${reading(withSwapped)}) nor the opposite corner order (${reading(withReversed)}) reads clearly better. Compare input.scale, input.mean, input.std, input.channels, input.resize and input.layout with the upstream preprocessing (docs/ADDING-A-MODEL.md)`
    }
  }
  line(smoke.pass, 4, 'smoke', smokeDetail + diagnosis)

  // 5. Scenes with no page. A failed run finds nothing, but it is not a correct "no page".
  let falsePositives = 0
  let failed = 0
  let firstError = ''
  for (let seed = EMPTY_SEEDS.first; seed < EMPTY_SEEDS.first + SCENES; seed++) {
    const r = await pipeline.detect(renderScene(seed, 'empty').pixels)
    if (r.error) {
      failed++
      firstError ||= r.error
    } else if (r.found) {
      falsePositives++
    }
  }
  const emptyPass = failed === 0 && falsePositives / SCENES <= EMPTY_LIMIT
  line(
    emptyPass,
    5,
    'empty',
    `${falsePositives} of ${SCENES} scenes with no page found (limit ${EMPTY_LIMIT * 100} %)${
      failed > 0 ? `; ${failed} runs failed, the first with: ${firstError}` : ''
    }`,
  )

  // 6. The benchmark, in its own process (run.ts is a CLI).
  let benchPass: boolean | null = null
  if (options.smartdoc === undefined) {
    line(null, 6, 'smartdoc', 'no --smartdoc given')
  } else {
    const out = mkdtempSync(join(tmpdir(), 'rn-scanner-bench-'))
    const every = String(options.every ?? 1)
    // SmartDoc may be sampled with --every; the synthetic set always runs whole, because
    // docs/PROVIDERS.md counts false positives over all of its empty scenes.
    const runs = [
      ['--dataset', 'smartdoc', '--smartdoc', options.smartdoc, '--every', every],
      ['--dataset', 'synthetic', '--every', '1'],
    ]
    benchPass = true
    for (const run of runs) {
      const proc = Bun.spawn(
        [
          process.execPath,
          // A path, not a URL's pathname: that keeps escapes such as %20 for a space.
          join(import.meta.dir, 'run.ts'),
          '--provider',
          dir,
          ...run,
          '--out',
          out,
        ],
        { stdout: 'inherit', stderr: 'inherit' },
      )
      if ((await proc.exited) !== 0) benchPass = false
    }
    line(
      benchPass,
      6,
      'smartdoc',
      benchPass
        ? `benchmark on SmartDoc (every ${every}) and the whole synthetic set: summaries in tools/benchmark/results/, per-frame CSV in ${out}`
        : `benchmark failed: no summary was written for the failed run (tools/benchmark/results/ holds older files); per-frame CSV in ${out}`,
    )
  }

  return smoke.pass && emptyPass && benchPass !== false
}

if (import.meta.main) {
  const usage = 'Usage: bun run model:check <model package dir> [--smartdoc <dir> [--every N]]'
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { smartdoc: { type: 'string' }, every: { type: 'string', default: '1' } },
  })
  const every = Number(values.every)
  if (positionals.length !== 1 || !Number.isInteger(every) || every < 1) {
    console.error(usage)
    process.exit(2)
  }
  const ok = await checkModelPackage(resolve(positionals[0] as string), {
    ...(values.smartdoc === undefined ? {} : { smartdoc: resolve(values.smartdoc) }),
    every,
  })
  process.exit(ok ? 0 : 1)
}
