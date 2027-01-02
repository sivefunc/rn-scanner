// The benchmark results of the repository, read when the site is built: no number of them is written in the site.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Hue } from '@/photos/catalog'
import { rankSpreads, wilson } from '../../../../tools/benchmark/src/metrics'

const RESULTS = join(process.cwd(), '../../tools/benchmark/results')
const read = (file: string) => JSON.parse(readFileSync(join(RESULTS, file), 'utf8'))
const readIfAny = (file: string) => (existsSync(join(RESULTS, file)) ? read(file) : null)
/** The phone's results: a Galaxy A07. */
const PHONE = 'device/SM-A075M'

/** A count, and of how many. */
export type Ratio = readonly [count: number, of: number]
export const percent = ([count, of]: Ratio) => (count / of) * 100
/** The 95 % confidence interval of a share, in percent. */
export const intervalOf = ([count, of]: Ratio) =>
  wilson(count, of).map((share) => share * 100) as [number, number]

// ---- The models, in the order of the site, each with its short name and its color.

const MODEL_IDS = {
  'docaligner-fastvit-t8': { name: 'FastViT-T8', hue: 'pink' },
  'docaligner-lcnet100': { name: 'LCNet-100', hue: 'green' },
  'docaligner-fastvit-sa24': { name: 'FastViT-SA24', hue: 'orange' },
  'makeacopy-docquad': { name: 'DocQuadNet', hue: 'blue' },
  'docaligner-lcnet050': { name: 'LCNet-050', hue: 'violet' },
} as const satisfies Record<string, { name: string; hue: Hue }>
export type ModelId = keyof typeof MODEL_IDS

/** How a model did in a set of pictures. */
export interface SetResult {
  pictures: number
  found: number
  right: number | null
  readable: number | null
  cornerErrPct: { p50: number; p95: number } | null
}
/** How much of the picture the page covers in the drawn scenes of each group. */
export const SIZES = [0.2, 0.35, 0.5, 0.6, 0.7, 0.8] as const
export const TILTS = ['upright', 'tilted'] as const
/** How much of the page is outside the picture. */
export const CUTS = ['0.15', '0.3'] as const

export const STEPS = {
  copyMs: 'Copy the frame',
  preprocessMs: 'Shrink it to 256 by 256',
  inferMs: 'The model',
  decodeMs: 'Read the corners',
  measureMs: 'Light, glare, focus',
  waitMs: 'Waiting',
} as const
export type Step = keyof typeof STEPS

export interface Model {
  id: ModelId
  name: string
  hue: Hue
  /** Its color next to the other models. */
  color: string
  megabytes: number
  sets: Record<string, SetResult>
  /** Pages found by how much of the picture they cover, in the order of `SIZES`. */
  sizes: Record<(typeof TILTS)[number], readonly Ratio[]>
  cuts: Record<(typeof CUTS)[number], Ratio>
  smartDoc: { frames: number; meanJI: number }
  training: string
  /** Two minutes of live camera. Null for a model that was not run on the phone. */
  phone: { inferMs: number; totalP95Ms: number; perSecond: number; memoryMiB: number } | null
  /** Another run, which timed every step of a frame: medians. */
  steps: (Record<Step, number> & { totalMs: number }) | null
  /** Its inference on a Mac, as a multiple of the default model's. */
  timesDefaultOnMac: number
}

const speedOnMac = read('speed-mac.json').models
const DEFAULT: ModelId = 'docaligner-fastvit-t8'
type Groups = Record<string, { found: number; frames: number }>

function load(id: ModelId, index: number): Model {
  const standard = read(`${id}-standard.json`)
  const bySize: Groups = read(`${id}-sizes.json`).groups
  const byCut = Object.entries(read(`${id}-cut.json`).groups as Groups)
  const smartDoc = read(`${id}-smartdoc15-ch1.json`)
  const live = readIfAny(`${PHONE}-${id}.json`)
  const steps = readIfAny(`${PHONE}-${id}-steps.json`)
  const sizesOf = (tilt: string) =>
    SIZES.map((size): Ratio => {
      const { found, frames } = bySize[`${tilt} ${size}`]!
      return [found, frames]
    })
  // A group is how much is outside and how large the page is: here only the first counts.
  const cutOf = (cut: string) =>
    byCut
      .filter(([group]) => group.startsWith(`${cut} `))
      .reduce<Ratio>(([count, of], [, group]) => [count + group.found, of + group.frames], [0, 0])
  const medians = (names: readonly string[]) =>
    Object.fromEntries(names.map((name) => [name, steps[name].p50]))
  return {
    id,
    ...MODEL_IDS[id],
    color: `var(--m${index})`,
    megabytes: speedOnMac[id].fileBytes / 1e6,
    sets: standard.parts,
    sizes: { upright: sizesOf('upright'), tilted: sizesOf('tilted') },
    cuts: { '0.15': cutOf('0.15'), '0.3': cutOf('0.3') },
    smartDoc: { frames: smartDoc.frames, meanJI: smartDoc.meanJI },
    training: standard.trainingData,
    phone: live && {
      inferMs: live.inferMs.p50,
      totalP95Ms: live.totalMs.p95,
      perSecond: live.detectionsPerS,
      memoryMiB: live.memory.pssKb.p50 / 1024,
    },
    steps: steps && (medians([...Object.keys(STEPS), 'totalMs']) as Model['steps']),
    timesDefaultOnMac: speedOnMac[id].inferMs.p50 / speedOnMac[DEFAULT].inferMs.p50,
  }
}
export const MODELS: readonly Model[] = (Object.keys(MODEL_IDS) as ModelId[]).map(load)
export const defaultModel = MODELS.find(({ id }) => id === DEFAULT)!

// ---- The sets of pictures.

export interface PictureSet {
  id: string
  name: string
  /** What is counted of it. */
  counts: 'right' | 'readable' | 'found'
  /** What a counted picture is, after "the ones where". */
  counted: string
  says: string
  note: string
  /** Where fewer is better. */
  fewer?: boolean
}
export const SETS: readonly PictureSet[] = [
  {
    id: 'rwmd',
    name: 'Real photos',
    counts: 'right',
    counted: 'the page was found right',
    says: '350 real phone photos of eleven kinds of documents, the hard ones. This set decides the order of the models.',
    note: 'RWMD-Extended. No model lists it in its training data.',
  },
  {
    id: 'midv2020',
    name: 'Identity cards',
    counts: 'right',
    counted: 'the card was found right',
    says: '100 photos of invented identity cards and passports.',
    note: 'MIDV-2020. The four DocAligner models list it for training or testing.',
  },
  {
    id: 'smartdoc15-ch1',
    name: 'Printed pages',
    counts: 'right',
    counted: 'the page was found right',
    says: '100 video frames of printed A4 pages on five backgrounds: the set most papers use.',
    note: 'SmartDoc 2015, challenge 1. All five authors list it, or a part of it, for training or testing.',
  },
  {
    id: 'synthetic',
    name: 'Drawn scenes',
    counts: 'right',
    counted: 'the page was found right',
    says: '200 scenes drawn by a program, with controlled size, light and blur. No model has seen them.',
    note: 'Our own synthetic set.',
  },
  {
    id: 'smartdoc15-ch2',
    name: 'Readable text',
    counts: 'readable',
    counted: 'the text could be read',
    says: '100 photos of printed text. Once straightened, a text reader (Tesseract) gets at most 5 % of the letters wrong.',
    note: 'SmartDoc 2015, challenge 2.',
  },
  {
    id: 'open-images',
    name: 'False alarms',
    counts: 'found',
    counted: 'a page was seen and there is none',
    says: '100 photos of tables, floors and rooms with no document at all. Here, fewer is better.',
    note: 'Open Images V7, each picture looked at.',
    fewer: true,
  },
]
export const REAL_PHOTOS = SETS[0]!
export const FALSE_ALARMS = SETS.at(-1)!

export function scoreOf({ sets }: Model, set: PictureSet): Ratio {
  const result = sets[set.id]!
  if (result.pictures === 0) throw new Error(`no pictures of ${set.id}`)
  return [result[set.counts] ?? 0, result.pictures]
}
export const realPhotosRight = (model: Model) => percent(scoreOf(model, REAL_PHOTOS))
/** The models from the best to the worst in a set. */
export const ranked = (set: PictureSet) =>
  MODELS.toSorted((a, b) => {
    const difference = percent(scoreOf(b, set)) - percent(scoreOf(a, set))
    return set.fewer ? -difference : difference
  })
/**
 * The places a model can have in a set: `[1, 3]` when it is tied with the other two of the first three, because their
 * intervals overlap. The same rule as docs/PROVIDERS.md.
 */
export function placesOf(model: Model, set: PictureSet): readonly [first: number, last: number] {
  const order = ranked(set)
  // `rankSpreads` takes larger as better.
  const intervals = order.map((other): [number, number] => {
    const [low, high] = wilson(...scoreOf(other, set))
    return set.fewer ? [1 - high, 1 - low] : [low, high]
  })
  return rankSpreads(intervals)[order.indexOf(model)]!
}

// ---- The phone, with the default model.

const operators = read(`${PHONE}-${DEFAULT}-operators.json`)
/** The parts of the network, from the picture to the heatmaps. */
const PARTS = {
  stem: 'Stem',
  stages_0: 'Stage 1',
  stages_1: 'Stage 2',
  stages_2: 'Stage 3',
  stages_3: 'Stage 4',
  'neck.0': 'Neck 1',
  'neck.1': 'Neck 2',
  'neck.2': 'Neck 3',
  head: 'Head',
}
export const INSIDE = {
  runs: operators.runs as number,
  totalMs: operators.inferMs.p50 as number,
  parts: Object.entries(PARTS).map(([part, name]) => ({
    name,
    ms: operators.byPart[part].ms as number,
    operations: operators.byPart[part].nodes as number,
  })),
}

const soak = read(`${PHONE}-${DEFAULT}-page-soak30.json`)
const memory = (soak.memory.series as { tS: number; pssKb: number }[]).map(({ tS, pssKb }) => ({
  minute: tS / 60,
  mebibytes: pssKb / 1024,
}))
export const SOAK = {
  minutes: soak.soak.minutes as number,
  passed: soak.soak.passed as boolean,
  everySeconds: soak.memory.everyS as number,
  memory,
  most: Math.max(...memory.map(({ mebibytes }) => mebibytes)),
  /** From the second minute, when everything is loaded, to the end. */
  rise: memory.at(-1)!.mebibytes - memory.find(({ minute }) => minute >= 2)!.mebibytes,
}

const captures = read(`${PHONE}-captures-focus-on-hold.json`)
const capturesBefore = read(`${PHONE}-captures-2027-01.json`)
const waitsOf = (run: typeof captures) => ({
  medianMs: run.waitMs.p50 as number,
  eachMs: (run.each as { waitMs: number }[]).map(({ waitMs }) => waitMs),
})
const ms = captures.stepMs as Record<string, number>
export const CAPTURE = {
  count: captures.captures as number,
  totalMs: ms.totalMs!,
  steps: [
    { name: 'The camera takes the photo', ms: ms.photoMs! },
    { name: 'Decode it', ms: ms.decodeMs! },
    { name: 'Find the page again', ms: ms['find.totalMs']! },
    {
      name: 'Straighten it',
      ms: ms['warp.copyMs']! + ms['warp.warpMs']! + ms['warp.filterMs']!,
    },
    { name: 'Save the page', ms: ms.savePageMs! },
  ],
  /** From holding the phone still to having the page, before the focus and the wait ran at once, and now. */
  waits: { before: waitsOf(capturesBefore), now: waitsOf(captures) },
}
