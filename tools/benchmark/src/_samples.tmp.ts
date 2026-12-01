import { writeFileSync, mkdirSync } from 'node:fs'
import { deflateSync, crc32 } from 'node:zlib'
import { drawScene, renderScene } from './synthetic'
const out = process.argv[2] as string
const seedsArg = process.argv[3]
mkdirSync(out, { recursive: true })
function png(rgba: Uint8ClampedArray, w: number, h: number) {
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) raw[y * (w * 3 + 1) + 1 + x * 3 + c] = rgba[(y * w + x) * 4 + c] as number
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]) }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
let seeds: number[]
if (seedsArg) seeds = seedsArg.split(',').map(Number)
else {
  const want: Record<string, number[]> = { noise: [], wood: [], checker: [], gradient: [] }
  for (let s = 0; s < 200; s++) { const { params } = drawScene(s, 'page'); const l = want[params.background]!; if (l.length < 2 && (l.length === 0 ? params.castShadow > 0 : true)) l.push(s) }
  seeds = Object.values(want).flat()
}
for (const s of seeds) {
  const kind = s >= 1000 ? 'empty' : 'page'
  const t = performance.now()
  const sc = renderScene(s, kind)
  const ms = performance.now() - t
  const p = sc.params
  const name = `${kind}-${String(s).padStart(4, '0')}-${p.background}.png`
  writeFileSync(`${out}/${name}`, png(sc.pixels.data, 1080, 1440))
  console.log(name, ms.toFixed(0) + 'ms', JSON.stringify({ a: p.aspect, cov: +p.coverage.toFixed(2), tilt: +p.tiltDeg.toFixed(0), gain: +p.gain.toFixed(2), blur: +p.blurSigma.toFixed(2), cast: +p.castShadow.toFixed(2), noise: +p.noiseSigma.toFixed(1), q: p.jpegQuality }))
}
