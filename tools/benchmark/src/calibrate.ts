// Calibrates the library's thresholds from the benchmark's per-frame data of the default model
// (docaligner-fastvit-t8) and writes `tools/benchmark/results/calibration.json`, with the rule and
// the bins behind every value. See "Calibration" in tools/benchmark/README.md.
//
//   bun tools/benchmark/src/calibrate.ts --smartdoc <dir> --smartdoc-csv <file> \
//     --synthetic-csv <file> --margins <file> [--margins <file> ...] --vision <file> [--vision ...]
//
// - `--smartdoc`: the SmartDoc frames directory (its annotations give each frame's true coverage
//   and angle); `--smartdoc-csv`, `--synthetic-csv`: the per-frame CSVs of `bun run bench`.
// - `--margins`: the CSVs of src/margins.ts (several when it ran in shards).
// - `--vision`: the JSON lines of cpp/tests/vision_bench.mm, over SmartDoc frames and the PNG
//   scenes of src/scenes.ts (`page-NNNN.png`, `empty-NNNN.png`).

import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { measureQuadIn } from '@sivefunc/react-native-scanner/src/logic/measure'
import type { Quad } from '@sivefunc/react-native-scanner/src/types'
import { percentile } from './metrics'
import { loadSmartDoc } from './smartdoc'
import { drawScene, HEIGHT, WIDTH } from './synthetic'

/** A bin needs at least this many frames for its median to count. */
export const BIN_MIN_FRAMES = 100

/** The median JI a bin needs, per preset. */
const PRESET_JI = { balanced: 0.95, strict: 0.98, permissive: 0.9 } as const
type Preset = keyof typeof PRESET_JI

/**
 * Width of the bins per measurement, in its own units: 0.05 for the fractions (coverage,
 * brightness), 5 degrees for the angle and 50 squared luma levels for the sharpness, whose units
 * a width of 0.05 does not fit.
 */
const BIN_WIDTH = { coverage: 0.05, brightness: 0.05, angle: 5, sharpness: 50 } as const

/** Margins whose mean JI is within this of the best count as equal. */
const MARGIN_TOLERANCE = 0.002
/** Largest false-positive rate on the empty scenes for `appleVisionMinConfidence`. */
const MAX_FALSE_POSITIVE_RATE = 0.01
/** The confidence values tried for `appleVisionMinConfidence`: 0, 0.05, ..., 1. */
const CONFIDENCE_STEPS = Array.from({ length: 21 }, (_, i) => round(i * 0.05))

/** One frame: the value of the measurement a threshold is about, and the JI it got. */
export interface Sample {
  readonly x: number
  readonly ji: number
}

/** Frames whose value is in `lo` (included) to `hi` (excluded), and their median JI. */
export interface Bin {
  readonly lo: number
  readonly hi: number
  readonly frames: number
  readonly medianJI: number
}

function round(v: number, digits = 6): number {
  return Number(v.toFixed(digits))
}

/**
 * The samples grouped in bins `width` wide from 0 (`[k * width, (k + 1) * width)`), sorted by
 * value, empty bins left out. A sample on a boundary goes to the bin above it. Non-finite values
 * are left out.
 */
export function binByValue(samples: readonly Sample[], width: number): Bin[] {
  const groups = new Map<number, number[]>()
  for (const s of samples) {
    if (!Number.isFinite(s.x) || !Number.isFinite(s.ji)) continue
    // The small epsilon keeps a value like 0.15 (0.1499999... in floating point) in its own bin.
    const k = Math.floor(s.x / width + 1e-9)
    const g = groups.get(k)
    if (g) g.push(s.ji)
    else groups.set(k, [s.ji])
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([k, jis]) => ({
      lo: round(k * width),
      hi: round((k + 1) * width),
      frames: jis.length,
      medianJI: round(percentile(jis, 50)),
    }))
}

/** How one threshold came out. */
interface RuleResult {
  /** The calibrated value; null when no bin met the rule (the source keeps its value). */
  readonly value: number | null
  readonly status: 'calibrated' | 'no bin met the rule'
  readonly rule: string
  /** The bin the value comes from, per dataset. */
  readonly bins: Record<string, Bin | null>
  /**
   * `ji`: a bin past the value (below a minimum, above a maximum) has enough frames and fails, so
   * the JI sets the limit. `data`: no bin past it has enough frames, so the value is where the
   * data stops, not a limit the detector showed.
   */
  readonly limitedBy?: 'ji' | 'data'
}

/**
 * A minimum (`min`) or a maximum (`max`) from one dataset's bins: the lower edge of the smallest
 * bin that meets `minMedianJI`, or the upper edge of the largest. Null when none meets it.
 */
export function pickBin(
  bins: readonly Bin[],
  minMedianJI: number,
  kind: 'min' | 'max',
): { bin: Bin; limitedBy: 'ji' | 'data' } | null {
  const meeting = bins.filter((b) => b.frames >= BIN_MIN_FRAMES && b.medianJI >= minMedianJI)
  const bin = kind === 'min' ? meeting[0] : meeting[meeting.length - 1]
  if (!bin) return null
  const past = bins.filter(
    (b) => b.frames >= BIN_MIN_FRAMES && (kind === 'min' ? b.hi <= bin.lo : b.lo >= bin.hi),
  )
  return { bin, limitedBy: past.length > 0 ? 'ji' : 'data' }
}

/**
 * A threshold from the bins of one or more datasets: per dataset as `pickBin`, then the most
 * demanding of them (the largest minimum, the smallest maximum), so the value holds on every
 * dataset. No value when a dataset has no bin that meets the rule.
 */
export function ruleOver(
  binsByDataset: Record<string, readonly Bin[]>,
  minMedianJI: number,
  kind: 'min' | 'max',
  rule: string,
): RuleResult {
  const picked = Object.fromEntries(
    Object.entries(binsByDataset).map(([name, bins]) => [name, pickBin(bins, minMedianJI, kind)]),
  )
  const bins = Object.fromEntries(Object.entries(picked).map(([k, p]) => [k, p?.bin ?? null]))
  const all = Object.values(picked)
  if (all.some((p) => p === null)) return { value: null, status: 'no bin met the rule', rule, bins }
  const edges = all.map((p) => (kind === 'min' ? p!.bin.lo : p!.bin.hi))
  const value = kind === 'min' ? Math.max(...edges) : Math.min(...edges)
  // The limit comes from the dataset that set the value.
  const setter = all.find((p) => (kind === 'min' ? p!.bin.lo : p!.bin.hi) === value)!
  return { value, status: 'calibrated', rule, bins, limitedBy: setter.limitedBy }
}

/**
 * Mean JI per margin, and the smallest margin within `MARGIN_TOLERANCE` of the best.
 *
 * @throws when `meanJIByMargin` is empty (the margin runs had no live/photo pair), so no
 *   calibration is written without a margin.
 */
export function pickMargin(meanJIByMargin: ReadonlyMap<number, number>): {
  value: number
  best: number
} {
  if (meanJIByMargin.size === 0) {
    throw new Error('no around-live rows in the --margins files: no margin to pick')
  }
  const best = Math.max(...meanJIByMargin.values())
  const margins = [...meanJIByMargin.keys()].sort((a, b) => a - b)
  const value = margins.find((m) => (meanJIByMargin.get(m) as number) >= best - MARGIN_TOLERANCE)
  return { value: value as number, best }
}

/** One answer of Vision on an image: whether it outlined a valid quad, and its confidence. */
export interface VisionAnswer {
  readonly found: boolean
  readonly confidence: number
}

/** Fraction of `answers` that the detector reports at `minConfidence` (found, confidence ≥ it). */
function reportedRate(answers: readonly VisionAnswer[], minConfidence: number): number {
  if (answers.length === 0) return Number.NaN
  return answers.filter((a) => a.found && a.confidence >= minConfidence).length / answers.length
}

/**
 * The smallest of `CONFIDENCE_STEPS` at which the rate of reported quads on scenes with no
 * document is at most `MAX_FALSE_POSITIVE_RATE`; null when even 1 is above it.
 *
 * @throws when `empty` has no answer (the Vision runs had no scene with no document), so no
 *   calibration is written without a confidence measured on one.
 */
export function pickMinConfidence(empty: readonly VisionAnswer[]): number | null {
  if (empty.length === 0) {
    throw new Error(
      'no answer on a scene with no document in the --vision files: no confidence to pick',
    )
  }
  return CONFIDENCE_STEPS.find((c) => reportedRate(empty, c) <= MAX_FALSE_POSITIVE_RATE) ?? null
}

/**
 * How the margin run was set up, in words, from the `every` and `lag` columns of its rows.
 *
 * @throws when the rows come from runs that differ in them, or lack them.
 */
export function marginSetup(rows: readonly Record<string, string | undefined>[]): string {
  const runs = [...new Set(rows.map((r) => `${r.every},${r.lag}`))]
  const [, every, lag] = /^(\d+),(\d+)$/.exec(runs[0] ?? '') ?? []
  if (runs.length !== 1 || !every || !lag) {
    throw new Error(
      `the --margins files need one --every and --lag, in their columns; they give: ${runs.join(' and ')} (run src/margins.ts again)`,
    )
  }
  return `SmartDoc: frame t - ${lag} is the live frame (the detector's quad on it, whole), frame t the photo, one photo in every ${every} frames; findPageQuad as capture runs it`
}

/** A per-frame CSV of `bun run bench` as rows keyed by column name. */
function readCsv(path: string): Record<string, string>[] {
  const text = gunzipSync(readFileSync(path)).toString('utf8').trim()
  const [head, ...lines] = text.split('\n')
  const cols = (head ?? '').split(',')
  return lines.map((l) => {
    const f = l.split(',')
    return Object.fromEntries(cols.map((c, i) => [c, f[i] ?? '']))
  })
}

/** Coverage and angle deviation of a true quad, as the library measures them on the whole image. */
function trueGeometry(q: Quad, aspect: number): { coverage: number; angle: number } {
  const m = measureQuadIn(q, aspect, { x: 0, y: 0, w: 1, h: 1 })
  return { coverage: m.coverage, angle: m.maxAngleDevDeg }
}

if (import.meta.main) {
  const { values: args } = parseArgs({
    options: {
      smartdoc: { type: 'string' },
      'smartdoc-csv': { type: 'string' },
      'synthetic-csv': { type: 'string' },
      margins: { type: 'string', multiple: true },
      vision: { type: 'string', multiple: true },
    },
  })
  if (
    !args.smartdoc ||
    !args['smartdoc-csv'] ||
    !args['synthetic-csv'] ||
    !args.margins ||
    !args.vision
  ) {
    console.error(
      'Usage: bun tools/benchmark/src/calibrate.ts --smartdoc <dir> --smartdoc-csv <file> --synthetic-csv <file> --margins <file>... --vision <file>...',
    )
    process.exit(2)
  }

  // Per frame: the true coverage and angle (from the annotation), and the measured brightness and
  // sharpness (from the CSV: inside the found quad's box, or the whole image when none was found).
  type Frame = {
    ji: number
    coverage: number
    angle: number
    brightness: number
    sharpness: number
  }
  const sdRows = new Map(readCsv(args['smartdoc-csv']).map((r) => [r.id as string, r]))
  const smartdoc: Frame[] = []
  for (const f of loadSmartDoc(args.smartdoc, 1)) {
    const r = sdRows.get(f.id)
    if (!r) throw new Error(`${f.id}: not in the SmartDoc CSV (it must come from --every 1)`)
    // SmartDoc frames are 1920x1080.
    const q = f.gt.map((p) => ({ x: p.x / 1920, y: p.y / 1080 })) as unknown as Quad
    smartdoc.push({
      ji: Number(r.ji),
      ...trueGeometry(q, 1920 / 1080),
      brightness: Number(r.brightness),
      sharpness: Number(r.sharpness),
    })
  }
  const synthetic: Frame[] = []
  for (const r of readCsv(args['synthetic-csv'])) {
    const id = r.id as string
    if (!id.startsWith('page/')) continue
    const { quad } = drawScene(Number(id.slice(5)), 'page')
    if (!quad) throw new Error(`${id}: no page`)
    const q = quad.map((p) => ({ x: p.x / WIDTH, y: p.y / HEIGHT })) as unknown as Quad
    synthetic.push({
      ji: Number(r.ji),
      ...trueGeometry(q, WIDTH / HEIGHT),
      brightness: Number(r.brightness),
      sharpness: Number(r.sharpness),
    })
  }

  const binsOf = (frames: Frame[], key: keyof typeof BIN_WIDTH) =>
    binByValue(
      frames.map((f) => ({ x: f[key], ji: f.ji })),
      BIN_WIDTH[key],
    )
  const bins = {
    coverage: { smartdoc: binsOf(smartdoc, 'coverage'), synthetic: binsOf(synthetic, 'coverage') },
    angle: { synthetic: binsOf(synthetic, 'angle') },
    brightness: { synthetic: binsOf(synthetic, 'brightness') },
    sharpness: { synthetic: binsOf(synthetic, 'sharpness') },
  }

  const presets = Object.fromEntries(
    (Object.keys(PRESET_JI) as Preset[]).map((preset) => {
      const ji = PRESET_JI[preset]
      return [
        preset,
        {
          minMedianJI: ji,
          thresholds: {
            minCoverage: ruleOver(
              bins.coverage,
              ji,
              'min',
              'lower edge of the smallest coverage bin that meets the JI, on both datasets (the larger of the two)',
            ),
            maxCoverage: ruleOver(
              { synthetic: bins.coverage.synthetic },
              ji,
              'max',
              'upper edge of the largest coverage bin that meets the JI, synthetic set only',
            ),
            maxAngleDevDeg: ruleOver(
              bins.angle,
              ji,
              'max',
              'upper edge of the largest angle bin that meets the JI, synthetic set',
            ),
            minBrightness: ruleOver(
              bins.brightness,
              ji,
              'min',
              'lower edge of the smallest brightness bin that meets the JI, synthetic set',
            ),
            minSharpness: ruleOver(
              bins.sharpness,
              ji,
              'min',
              'lower edge of the smallest sharpness bin that meets the JI, synthetic set',
            ),
            maxGlare: {
              value: null,
              status: 'not calibrated',
              rule: 'neither dataset has glare',
            },
          },
        },
      ]
    }),
  )

  // redetectMargin: mean JI per mode over the photos of the margin run.
  const marginRows = args.margins.flatMap(readCsv)
  const setup = marginSetup(marginRows)
  const byMode = new Map<string, { sum: number; n: number; sources: Record<string, number> }>()
  for (const r of marginRows) {
    const m = byMode.get(r.mode as string) ?? { sum: 0, n: 0, sources: {} }
    m.sum += Number(r.ji)
    m.n++
    m.sources[r.source as string] = (m.sources[r.source as string] ?? 0) + 1
    byMode.set(r.mode as string, m)
  }
  const meanByMargin = new Map<number, number>()
  for (const [mode, m] of byMode) {
    if (mode.startsWith('around-live:')) meanByMargin.set(Number(mode.split(':')[1]), m.sum / m.n)
  }
  const margin = pickMargin(meanByMargin)
  const photos = byMode.get('whole-photo')?.n ?? 0

  // appleVisionMinConfidence: Vision's answers by image kind.
  const vision = {
    smartdoc: [] as VisionAnswer[],
    page: [] as VisionAnswer[],
    empty: [] as VisionAnswer[],
  }
  let visionErrors = 0
  for (const path of args.vision) {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.trim()) continue
      const a = JSON.parse(line) as {
        path: string
        found?: boolean
        confidence?: number
        error?: string
      }
      if (a.error !== undefined) {
        visionErrors++
        continue
      }
      const answer = { found: a.found === true, confidence: a.confidence ?? 0 }
      const name = basename(a.path)
      if (name.startsWith('empty-')) vision.empty.push(answer)
      else if (name.startsWith('page-')) vision.page.push(answer)
      else vision.smartdoc.push(answer)
    }
  }
  const minConfidence = pickMinConfidence(vision.empty)
  const rates = (c: number) => ({
    falsePositiveRate: round(reportedRate(vision.empty, c)),
    foundRateSmartDoc: round(reportedRate(vision.smartdoc, c)),
    foundRateSyntheticPages: round(reportedRate(vision.page, c)),
  })

  const calibration = {
    generatedBy: 'tools/benchmark/src/calibrate.ts',
    date: new Date().toISOString().slice(0, 10),
    provider: 'docaligner-fastvit-t8',
    method: {
      binStatistic:
        'median JI of the frames whose value falls in the bin; a frame where no quad was found counts with JI 0',
      minFramesPerBin: BIN_MIN_FRAMES,
      binWidth: BIN_WIDTH,
      coverageAndAngle:
        'of the true quad (the annotation), as measureQuadIn measures them on the whole image, so a frame the detector missed still falls in its bin',
      brightnessAndSharpness:
        'as the benchmark measured them: inside the box of the found quad, or the whole image when none was found',
      frames: { smartdoc: smartdoc.length, synthetic: synthetic.length },
    },
    presets,
    redetectMargin: {
      value: margin.value,
      status: 'calibrated',
      rule: `the smallest margin whose mean JI is within ${MARGIN_TOLERANCE} of the best`,
      setup,
      photos,
      bestMeanJI: round(margin.best),
      modes: Object.fromEntries(
        [...byMode.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([mode, m]) => [mode, { meanJI: round(m.sum / m.n), sources: m.sources }]),
      ),
    },
    appleVisionMinConfidence: {
      value: minConfidence,
      status: minConfidence === null ? 'no value met the rule' : 'calibrated',
      rule: `the smallest of 0, 0.05, ..., 1 at which at most ${MAX_FALSE_POSITIVE_RATE * 100} % of the scenes with no document get a quad`,
      measuredOn:
        "macOS (the Mac's Vision framework, cpp/tests/vision_bench.mm, still-image path), not an iPhone",
      images: {
        emptyScenes: vision.empty.length,
        syntheticPages: vision.page.length,
        smartdocFrames: vision.smartdoc.length,
        errors: visionErrors,
      },
      at: Object.fromEntries(CONFIDENCE_STEPS.map((c) => [c.toFixed(2), rates(c)])),
    },
    bins,
  }
  const out = new URL('../results/calibration.json', import.meta.url)
  writeFileSync(out, `${JSON.stringify(calibration, null, 2)}\n`)
  const summary = Object.entries(presets).map(
    ([p, { thresholds }]) =>
      `${p}: ${Object.entries(thresholds)
        .map(([k, r]) => `${k} ${r.value ?? '-'}`)
        .join(', ')}`,
  )
  console.log(summary.join('\n'))
  console.log(`redetectMargin ${margin.value}, appleVisionMinConfidence ${minConfidence ?? '-'}`)
  console.log(`Wrote ${fileURLToPath(out)}`)
}
