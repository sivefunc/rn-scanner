// The benchmark results of the repository, read when the site is built: no number of them is written in the site.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const RESULTS = join(process.cwd(), '../../tools/benchmark/results')
const read = (file: string) => JSON.parse(readFileSync(join(RESULTS, file), 'utf8'))
const readIfAny = (file: string) => (existsSync(join(RESULTS, file)) ? read(file) : null)

/** The models, in the order of the site, with the short name of each one. */
const NAMES = {
  'docaligner-fastvit-t8': 'FastViT-T8',
  'docaligner-lcnet100': 'LCNet-100',
  'docaligner-fastvit-sa24': 'FastViT-SA24',
  'makeacopy-docquad': 'DocQuadNet',
  'docaligner-lcnet050': 'LCNet-050',
} as const
export type ModelId = keyof typeof NAMES

/** How a model did in a set of pictures. */
export interface SetResult {
  pictures: number
  found: number
  right: number | null
  readable: number | null
  cornerErrPct: { p50: number; p95: number } | null
}
/** A count, and of how many. */
export type Ratio = readonly [count: number, of: number]

export interface Model {
  id: ModelId
  name: string
  megabytes: number
  /** By set: `rwmd` is the 350 real photos. */
  sets: Record<string, SetResult>
  training: string
  /** Two minutes of live camera on a Galaxy A07. Null for a model that was not run there. */
  phone: {
    inferMs: number
    totalP95Ms: number
    perSecond: number
    memoryMiB: number
  } | null
}

const speedOnMac = read('speed-mac.json')
export const MODELS: readonly Model[] = (Object.keys(NAMES) as ModelId[]).map((id) => {
  const standard = read(`${id}-standard.json`)
  const device = readIfAny(`device/SM-A075M-${id}.json`)
  return {
    id,
    name: NAMES[id],
    megabytes: speedOnMac.models[id].fileBytes / 1e6,
    sets: standard.parts,
    training: standard.trainingData,
    phone: device && {
      inferMs: device.inferMs.p50,
      totalP95Ms: device.totalMs.p95,
      perSecond: device.detectionsPerS,
      memoryMiB: device.memory.pssKb.p50 / 1024,
    },
  }
})
/** Percent of the 350 real photos where the page was right: what orders the models. */
export function realPhotosRight({ sets }: Model): number {
  const { right, pictures } = sets.rwmd!
  return ((right ?? 0) / pictures) * 100
}
