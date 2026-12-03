// Writes scenes of the synthetic set as PNG files, for detectors that read images from disk (the
// Apple Vision run of the calibration, cpp/tests/vision_bench.mm). PNG keeps the scene's pixels
// exactly; the files are about 3 MB each, so write them outside the repository and delete them
// after the run: they are regenerated from their seeds.
//
//   bun tools/benchmark/src/scenes.ts --out <dir> [--shard i/n]
//
// Files: `<dir>/page-NNNN.png` (seeds 0..999) and `<dir>/empty-NNNN.png` (seeds 1000..1199).
// `--shard i/n` writes only the seeds with `seed % n === i`, to split the work over processes.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { deflateSync } from 'node:zlib'
import type { Pixels } from './pipeline'
import { EMPTY_SEEDS, PAGE_SEEDS, renderScene } from './synthetic'

/**
 * `px` as a PNG file: 8-bit RGB (alpha dropped, the scenes are opaque), no interlace, filter 0 on
 * every row, zlib level 6. PNG layout from the PNG specification (ISO/IEC 15948): signature,
 * IHDR, IDAT, IEND, each chunk with a CRC-32 of its type and data.
 */
export function encodePng(px: Pixels): Uint8Array {
  const { width, height, data } = px
  const raw = new Uint8Array(height * (1 + 3 * width))
  for (let y = 0; y < height; y++) {
    const row = y * (1 + 3 * width) // the filter byte of the row stays 0 (None)
    for (let x = 0; x < width; x++) {
      const s = 4 * (y * width + x)
      const d = row + 1 + 3 * x
      raw[d] = data[s] as number
      raw[d + 1] = data[s + 1] as number
      raw[d + 2] = data[s + 2] as number
    }
  }
  const chunk = (type: string, body: Uint8Array) => {
    const out = new Uint8Array(12 + body.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, body.length)
    out.set(new TextEncoder().encode(type), 4)
    out.set(body, 8)
    view.setUint32(8 + body.length, Bun.hash.crc32(out.subarray(4, 8 + body.length)))
    return out
  }
  const ihdr = new Uint8Array(13)
  const h = new DataView(ihdr.buffer)
  h.setUint32(0, width)
  h.setUint32(4, height)
  ihdr.set([8, 2, 0, 0, 0], 8) // bit depth 8, color type 2 (RGB), deflate, filter 0, no interlace
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', new Uint8Array(0)),
  ]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

if (import.meta.main) {
  const { values: args } = parseArgs({
    options: { out: { type: 'string' }, shard: { type: 'string', default: '0/1' } },
  })
  if (!args.out) {
    console.error('Usage: bun tools/benchmark/src/scenes.ts --out <dir> [--shard i/n]')
    process.exit(2)
  }
  const [i, n] = (args.shard ?? '0/1').split('/').map(Number) as [number, number]
  if (!(Number.isInteger(i) && Number.isInteger(n) && n >= 1 && i >= 0 && i < n)) {
    console.error('--shard must be i/n with 0 <= i < n')
    process.exit(2)
  }
  const out = resolve(args.out)
  mkdirSync(out, { recursive: true })
  const write = (first: number, count: number, kind: 'page' | 'empty') => {
    for (let seed = first; seed < first + count; seed++) {
      if (seed % n !== i) continue
      const file = join(out, `${kind}-${String(seed).padStart(4, '0')}.png`)
      writeFileSync(file, encodePng(renderScene(seed, kind).pixels))
    }
  }
  write(EMPTY_SEEDS.first, EMPTY_SEEDS.count, 'empty')
  write(PAGE_SEEDS.first, PAGE_SEEDS.count, 'page')
  console.log(`shard ${i}/${n} done`)
}
