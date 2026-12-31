// The parts of the standard run where a mistake would only show as a slightly wrong score: which
// pictures it takes, pixels and orientation of other people's files, corner order, the reading
// error, and the ranks. No download and no model.

import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { jaccardSmartDoc, rankSpreads, wilson } from './metrics'
import { decodePng, jpegOrientation, orient, shrink } from './pictures'
import { characterErrorRate } from './reading'
import { encodePng } from './scenes'
import { clockwise, loadEntries, SOURCES } from './sources'
import { itemsOf, type Score, summarizePart } from './standard'

const count = (parts: readonly { part: string }[]) =>
  Object.fromEntries(
    [...new Set(parts.map((p) => p.part))].map((k) => [
      k,
      parts.filter((p) => p.part === k).length,
    ]),
  )

test('the standard run is the same 1,000 pictures, chosen by a rule and not by hand', () => {
  const entries = loadEntries(false)
  expect(count(itemsOf(entries, false))).toEqual({
    rwmd: 350,
    midv2020: 100,
    'smartdoc15-ch1': 100,
    'smartdoc15-ch2': 100,
    'open-images': 100,
    synthetic: 200,
    'synthetic-empty': 50,
  })
  expect(new Set(entries.map((e) => `${e.source}/${e.name}`)).size).toBe(entries.length)
  const all = loadEntries(true)
  const names = (source: string, standard: boolean) =>
    all.filter((e) => e.source === source && (e.standard || !standard)).map((e) => e.name)
  // RWMD-Extended: the 350 names with the lowest sha256, of the 633 of its test part.
  const hash = (name: string) => createHash('sha256').update(name).digest('hex')
  const byHash = names('rwmd', false).sort((a, b) => (hash(a) < hash(b) ? -1 : 1))
  expect(byHash.length).toBe(633)
  expect(names('rwmd', true).sort()).toEqual(byHash.slice(0, 350).sort())
  // MIDV-2020: photos 05, 15, ... 95 of each of its ten documents, one or two per condition.
  expect(names('midv2020', false).length).toBe(1000)
  expect(names('midv2020', true)).toEqual(names('midv2020', false).filter((n) => /5\.jpg$/.test(n)))
  // SmartDoc: the middle row of each hundredth of its test part.
  for (const source of ['smartdoc15-ch1', 'smartdoc15-ch2'] as const) {
    const { rows } = SOURCES[source]
    const middle = Array.from({ length: 100 }, (_, i) =>
      String(Math.floor(((i + 0.5) * rows) / 100)),
    )
    expect(names(source, true)).toEqual(middle)
    expect(names(source, false).length).toBe(rows)
  }
})

test('an app that installs the library gets nothing of the benchmark', async () => {
  const read = (path: string) => Bun.file(new URL(`../../../${path}`, import.meta.url)).json()
  const library = await read('packages/rn-scanner/package.json')
  const benchmark = await read('tools/benchmark/package.json')
  expect(benchmark.private).toBe(true)
  // npm packs what `files` lists, inside the package's own folder.
  expect(library.files.length).toBeGreaterThan(0)
  expect(library.files.filter((f: string) => f.includes('..'))).toEqual([])
  const needs = Object.keys({ ...library.dependencies, ...library.peerDependencies })
  expect(needs).not.toContain(benchmark.name)
})

test('decodePng undoes every filter', () => {
  const [width, height] = [5, 5]
  const pixel = (x: number, y: number, c: number) => (x * 37 + y * 91 + c * 53 + x * y * 7) % 256
  // One row per filter, encoded here by the specification's formulas.
  const raw = new Uint8Array(height * (1 + 3 * width))
  const at = (x: number, y: number, c: number) => (x < 0 || y < 0 ? 0 : pixel(x, y, c))
  for (let y = 0; y < height; y++) {
    raw[y * (1 + 3 * width)] = y
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        const [a, b, d] = [at(x - 1, y, c), at(x, y - 1, c), at(x - 1, y - 1, c)]
        const p = a + b - d
        const near = [a, b, d].sort((m, n) => Math.abs(p - m) - Math.abs(p - n))[0] as number
        const guess = [0, a, b, (a + b) >> 1, near][y] as number
        raw[y * (1 + 3 * width) + 1 + 3 * x + c] = pixel(x, y, c) - guess
      }
    }
  }
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const [x, y] = [i % width, Math.floor(i / width)]
    data.set([pixel(x, y, 0), pixel(x, y, 1), pixel(x, y, 2), 255], i * 4)
  }
  const plain = encodePng({ data, width, height })
  expect(decodePng(plain).data).toEqual(data)
  // The same file with the filtered rows in place of its IDAT.
  const view = new DataView(plain.buffer)
  const idat = 33
  const body = deflateSync(raw)
  const file = new Uint8Array(idat + 12 + body.length + 12)
  file.set(plain.subarray(0, idat))
  new DataView(file.buffer).setUint32(idat, body.length)
  file.set(new TextEncoder().encode('IDAT'), idat + 4)
  file.set(body, idat + 8)
  file.set(plain.subarray(idat + 12 + view.getUint32(idat)), idat + 12 + body.length)
  expect(decodePng(file).data).toEqual(data)
})

test('a photo is turned as its EXIF orientation says', () => {
  // 3 x 2 pixels, numbered: 1 2 3 / 4 5 6.
  const px = (ids: number[], width: number) => ({
    data: new Uint8ClampedArray(ids.flatMap((v) => [v, v, v, 255])),
    width,
    height: ids.length / width,
  })
  const ids = (p: { data: Uint8ClampedArray }) => [...p.data].filter((_, i) => i % 4 === 0)
  const stored = px([1, 2, 3, 4, 5, 6], 3)
  const shown: Record<number, [number[], number]> = {
    1: [[1, 2, 3, 4, 5, 6], 3],
    2: [[3, 2, 1, 6, 5, 4], 3],
    3: [[6, 5, 4, 3, 2, 1], 3],
    4: [[4, 5, 6, 1, 2, 3], 3],
    5: [[1, 4, 2, 5, 3, 6], 2],
    6: [[4, 1, 5, 2, 6, 3], 2],
    7: [[6, 3, 5, 2, 4, 1], 2],
    8: [[3, 6, 2, 5, 1, 4], 2],
  }
  for (const [orientation, [want, width]] of Object.entries(shown)) {
    const got = orient(stored, Number(orientation))
    expect([ids(got), got.width]).toEqual([want, width])
  }
  // A JPEG header with orientation 6, big and little endian.
  for (const little of [false, true]) {
    const b = new Uint8Array(40)
    const v = new DataView(b.buffer)
    b.set([0xff, 0xd8, 0xff, 0xe1])
    v.setUint16(4, 34)
    b.set(new TextEncoder().encode('Exif'), 6)
    v.setUint16(12, little ? 0x4949 : 0x4d4d)
    v.setUint16(14, 42, little)
    v.setUint32(16, 8, little)
    v.setUint16(20, 1, little)
    v.setUint16(22, 0x0112, little)
    v.setUint16(24, 3, little)
    v.setUint32(26, 1, little)
    v.setUint16(30, 6, little)
    expect(jpegOrientation(b)).toBe(6)
  }
  expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBe(1)
})

test('shrink averages whole blocks', () => {
  const data = new Uint8ClampedArray(
    [10, 30, 50, 70, 1, 2, 90, 110, 130, 150, 3, 4].flatMap((v) => [v, v, v, 255]),
  )
  const small = shrink({ data, width: 6, height: 2 }, 2)
  expect([small.width, small.height]).toEqual([3, 1])
  expect([...small.data].filter((_, i) => i % 4 === 0)).toEqual([60, 100, 3])
})

test('corners come out clockwise from any order, and JI does not depend on the page size given', () => {
  const page = [
    { x: 10, y: 12 },
    { x: 90, y: 20 },
    { x: 80, y: 140 },
    { x: 5, y: 120 },
  ]
  const [a, b, c, d] = page as [
    (typeof page)[0],
    (typeof page)[0],
    (typeof page)[0],
    (typeof page)[0],
  ]
  for (const order of [
    [a, b, c, d],
    [d, c, b, a],
    [c, a, d, b],
  ]) {
    const q = clockwise(order)
    const area = q.reduce((s, p, i) => {
      const n = q[(i + 1) % 4] as typeof p
      return s + p.x * n.y - n.x * p.y
    }, 0)
    expect(area).toBeGreaterThan(0)
    expect(q.map((p) => page.indexOf(p)).sort()).toEqual([0, 1, 2, 3])
  }
  const truth = clockwise(page)
  const found = clockwise(page.map((p) => ({ x: p.x + 4, y: p.y - 3 })))
  expect(jaccardSmartDoc(found, truth, 1, 1)).toBeCloseTo(
    jaccardSmartDoc(found, truth, 210, 297),
    9,
  )
})

test('characterErrorRate counts letters, not case or line breaks', () => {
  expect(characterErrorRate('The  quick\nBROWN fox', 'the quick brown fox')).toBe(0)
  expect(characterErrorRate('kitten', 'sitting')).toBeCloseTo(3 / 7)
  expect(characterErrorRate('', 'abcd')).toBe(1)
})

test('a summary counts misses as JI 0 and unread pages as not readable', () => {
  const score = (s: Partial<Score>): Score => ({
    part: 'smartdoc15-ch2',
    id: '',
    model: '',
    found: true,
    ji: null,
    cornerErrPct: null,
    cer: null,
    ...s,
  })
  expect(
    summarizePart([score({ cer: 0.05 }), score({ cer: 0.06 }), score({ found: false })]),
  ).toEqual({
    pictures: 3,
    found: 2,
    readable: 1,
  })
  const page = (ji: number, err: number | null) =>
    score({ part: 'rwmd', ji, cornerErrPct: err, found: err !== null })
  expect(summarizePart([page(0.95, 1), page(0.89, 3), page(0, null)])).toEqual({
    pictures: 3,
    found: 2,
    right: 1,
    meanJI: 0.6133,
    cornerErrPct: { p50: 2, p95: 2.9 },
  })
})

test('ranks are shared by models whose intervals overlap', () => {
  const [low, high] = wilson(851, 1000)
  expect([low, high].map((v) => Number(v.toFixed(4)))).toEqual([0.8276, 0.8718])
  expect(wilson(0, 200)[0]).toBe(0)
  expect(
    rankSpreads([
      [0.4, 0.5],
      [0.45, 0.55],
      [0.1, 0.2],
    ]),
  ).toEqual([
    [1, 2],
    [1, 2],
    [3, 3],
  ])
})
