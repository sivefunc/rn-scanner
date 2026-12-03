// Measures the margin of the `around-live` redetection on SmartDoc, for the calibration
// (src/calibrate.ts). Frame `t - lag` of a clip stands for the live frame and frame `t` for the
// photo: the detector runs on the live frame (whole), and the library's own `findPageQuad` finds
// the page on the photo, as `capture` does, once with `whole-photo` and once with `around-live` for
// each margin. The Jaccard index of the quad it returns is scored against the photo's annotation.
//
//   bun tools/benchmark/src/margins.ts --provider <model package> --smartdoc <dir> --out <dir>
//     [--every 10] [--lag 5] [--shard i/n]
//
// Output: `<out>/<provider>-smartdoc15-ch1-margins[-i-of-n].csv.gz`, one row per photo and mode:
// `id,mode,source,ji` (mode `whole-photo` or `around-live:<margin>`; source as `Page.quadSource`).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import jpeg from 'jpeg-js'
import { findPageQuad } from 'rn-scanner/src/logic/redetect'
import type { Quad, Rect } from 'rn-scanner/src/types'
import { jaccardSmartDoc, type Quad4 } from './metrics'
import { createBenchPipeline, type Pixels } from './pipeline'
import { loadSmartDoc, type SmartDocFrame } from './smartdoc'

/** The margins measured, per side, as a fraction of the live quad's box (see `cropAround`). */
export const MARGINS = [0.05, 0.1, 0.15, 0.2, 0.3] as const

/** `backgroundNN/<model>/frame_NNNN` split into its clip and its frame index. */
export function clipAndIndex(id: string): { clip: string; index: number } {
  const slash = id.lastIndexOf('/')
  const index = Number(id.slice(slash + 1).replace(/^frame_/, ''))
  if (slash < 0 || !Number.isInteger(index)) throw new Error(`not a SmartDoc frame id: '${id}'`)
  return { clip: id.slice(0, slash), index }
}

/**
 * The pairs (live, photo) of `frames`: every photo `t` with `(t - 1) % every === 0` whose clip has
 * frame `t - lag`, in the order of `frames`.
 */
export function livePhotoPairs(
  frames: readonly SmartDocFrame[],
  every: number,
  lag: number,
): { live: SmartDocFrame; photo: SmartDocFrame }[] {
  const byId = new Map(frames.map((f) => [f.id, f]))
  const pairs: { live: SmartDocFrame; photo: SmartDocFrame }[] = []
  for (const photo of frames) {
    const { clip, index } = clipAndIndex(photo.id)
    if ((index - 1) % every !== 0) continue
    const live = byId.get(`${clip}/frame_${String(index - lag).padStart(4, '0')}`)
    if (live) pairs.push({ live, photo })
  }
  return pairs
}

if (import.meta.main) {
  const { values: args } = parseArgs({
    options: {
      provider: { type: 'string' },
      smartdoc: { type: 'string' },
      out: { type: 'string' },
      every: { type: 'string', default: '10' },
      lag: { type: 'string', default: '5' },
      shard: { type: 'string', default: '0/1' },
    },
  })
  if (!args.provider || !args.smartdoc || !args.out) {
    console.error(
      'Usage: bun tools/benchmark/src/margins.ts --provider <dir> --smartdoc <dir> --out <dir> [--every 10] [--lag 5] [--shard i/n]',
    )
    process.exit(2)
  }
  const every = Number(args.every)
  const lag = Number(args.lag)
  const [shard, shards] = (args.shard ?? '0/1').split('/').map(Number) as [number, number]
  // Checked before anything runs: a value outside these leaves no pair and writes an empty CSV.
  if (!Number.isInteger(every) || every < 1 || !Number.isInteger(lag) || lag < 1) {
    console.error('--every and --lag must be positive integers')
    process.exit(2)
  }
  if (!(
    Number.isInteger(shard) &&
    Number.isInteger(shards) &&
    shards >= 1 &&
    shard >= 0 &&
    shard < shards
  )) {
    console.error('--shard must be i/n with 0 <= i < n')
    process.exit(2)
  }
  const providerDir = resolve(args.provider)
  const manifestPath = join(providerDir, 'manifest.json')
  const { file } = (await Bun.file(manifestPath).json()) as { file: string }
  const pipeline = await createBenchPipeline(manifestPath, join(providerDir, file))

  const all: SmartDocFrame[] = []
  for await (const f of loadSmartDoc(resolve(args.smartdoc), 1)) all.push(f)
  const pairs = livePhotoPairs(all, every, lag).filter((_, i) => i % shards === shard)
  console.log(`${pipeline.manifest.id}: ${pairs.length} photos (every ${every}, lag ${lag})`)

  const readJpeg = async (path: string): Promise<Pixels> => {
    const img = jpeg.decode(await Bun.file(path).bytes(), { useTArray: true, formatAsRGBA: true })
    const data = new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.length)
    return { data, width: img.width, height: img.height }
  }

  const rows = ['id,mode,source,ji']
  const started = performance.now()
  for (const [n, { live, photo }] of pairs.entries()) {
    const liveImg = await readJpeg(live.path)
    const liveResult = await pipeline.detect(liveImg)
    const liveQuad = liveResult.found ? liveResult.quad : null
    const img = await readJpeg(photo.path)
    // The whole-photo detection runs once and serves every mode's fallback.
    let whole: Promise<Quad | null> | undefined
    const detect = (crop?: Rect): Promise<Quad | null> => {
      const run = () => pipeline.detect(img, crop).then((r) => (r.found ? r.quad : null))
      if (crop) return run()
      whole ??= run()
      return whole
    }
    const score = (q: Quad) =>
      jaccardSmartDoc(
        q.map((p) => ({ x: p.x * img.width, y: p.y * img.height })) as unknown as Quad4,
        photo.gt,
        photo.docW,
        photo.docH,
      )
    const modes: [string, 'whole-photo' | 'around-live', number][] = [
      ['whole-photo', 'whole-photo', 0],
      ...MARGINS.map((m): [string, 'around-live', number] => [
        `around-live:${m}`,
        'around-live',
        m,
      ]),
    ]
    for (const [name, mode, margin] of modes) {
      const { quad, source } = await findPageQuad(mode, margin, liveQuad, detect)
      rows.push(`${photo.id},${name},${source},${score(quad).toFixed(4)}`)
    }
    if ((n + 1) % 100 === 0) {
      const s = (performance.now() - started) / 1000
      console.log(`${n + 1}/${pairs.length}  ${((n + 1) / s).toFixed(2)} photos/s`)
    }
  }
  const out = resolve(args.out)
  mkdirSync(out, { recursive: true })
  const suffix = shards > 1 ? `-${shard}-of-${shards}` : ''
  const path = join(out, `${pipeline.manifest.id}-smartdoc15-ch1-margins${suffix}.csv.gz`)
  writeFileSync(path, gzipSync(`${rows.join('\n')}\n`))
  console.log(`${path}: ${rows.length - 1} rows`)
}
