// The public photo sets of the default benchmark: where each picture is, how it is downloaded and
// checked, and what is known about it (the page's corners, its text, or that there is no page).
//
// Nothing of these datasets is in the repository but `pictures.csv`: the name of each picture, the
// bytes of its source file it is in, and its sha256. The pictures and their annotations are
// downloaded from their authors' hosting (or a mirror) into `picturesDir()`. Some of the photos show
// other people's papers: link to them, never copy them here.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import type { Pt, Quad4 } from './metrics'

/** The photo sets, by the name `--set` takes. */
export const SOURCES = {
  rwmd: {
    title: 'RWMD-Extended',
    what: 'real phone photos of eleven kinds of documents, its test part',
    license: 'Creative Commons Attribution, no version stated',
    home: 'https://github.com/mira-ai-lab/rdlnet',
    // One zip on the authors' Google Drive; `confirm=t` skips the page that warns about its size.
    url: 'https://drive.usercontent.google.com/download?id=1hkHizn_pWpdjDnXO0MKrxfBWgRbcbzAJ&export=download&confirm=t',
  },
  midv2020: {
    title: 'MIDV-2020',
    what: 'photos of 1,000 invented identity cards and passports',
    license: 'CC BY-SA 2.5',
    // Zenodo, not the authors' FTP server: on 2026-12-31 that server held files left by strangers.
    home: 'https://zenodo.org/records/18786808',
    url: 'https://zenodo.org/records/18786808/files/photo.tar?download=1',
  },
  'smartdoc15-ch1': {
    title: 'SmartDoc 2015, challenge 1',
    what: 'video frames of 30 printed A4 pages on five backgrounds',
    license: 'CC BY 4.0',
    home: 'https://zenodo.org/records/1230218',
    // A mirror on Hugging Face that serves single frames; the original is one archive of 1 GB.
    url: 'dronefreak/SmartDoc2015-Page-Detection',
    rows: 24889,
  },
  'smartdoc15-ch2': {
    title: 'SmartDoc 2015, challenge 2',
    what: 'photos of 50 printed pages whose exact text is known',
    license: 'CC BY 4.0',
    home: 'https://zenodo.org/records/2572929',
    url: 'dronefreak/SmartDoc2015-OCR',
    rows: 8470,
  },
  'open-images': {
    title: 'Open Images V7',
    what: 'photos of tables, floors and rooms with no document, each looked at',
    license: 'CC BY 2.0 as listed by the dataset',
    home: 'https://storage.googleapis.com/openimages/web/index.html',
    url: 'https://open-images-dataset.s3.amazonaws.com/validation/',
  },
} as const

/** Name of a photo set. */
export type Source = keyof typeof SOURCES

/** One line of `pictures.csv`. */
export interface Entry {
  readonly source: Source
  /** In the default run; the others only with `--full`. */
  readonly standard: boolean
  /** File name in its set, or the row of the mirror for SmartDoc. */
  readonly name: string
  /** First byte and length in the source file; both 0 when the picture is a file of its own. */
  readonly offset: number
  readonly length: number
  /** Of the picture's file, unpacked; empty for a SmartDoc row outside the standard run. */
  readonly sha256: string
  /**
   * Of the corners and text kept with a SmartDoc picture; empty for a row outside the standard run and
   * for the other sets, whose annotation files are in `ANNOTATIONS`.
   */
  readonly rowSha256: string
}

/** What is known about a picture. */
export interface Truth {
  /** The page's corners in pixels of the upright picture, clockwise; null when there is no page. */
  readonly quad: Quad4 | null
  /** The page's text; null when the set does not give it. */
  readonly text: string | null
}

/** SmartDoc: pictures and annotations come as rows of a mirror, not as files of an archive. */
const isRow = (source: string | undefined) =>
  source === 'smartdoc15-ch1' || source === 'smartdoc15-ch2'
const SHA256 = /^[0-9a-f]{64}$/
const HEADER = 'source,standard,name,offset,length,sha256,rowSha256'

/** Parses `pictures.csv` (its first line is `HEADER`). */
function parseEntries(csv: string): Entry[] {
  const [head, ...lines] = csv.trim().split('\n')
  if (head !== HEADER) throw new Error('pictures.csv: header')
  return lines.map((line, i) => {
    const [source, standard, name, offset, length, sha256, rowSha256] = line.split(',')
    const hashes = [sha256, ...(isRow(source) ? [rowSha256] : [])]
    if (!source || !(source in SOURCES) || !name || !hashes.every((h) => SHA256.test(h ?? ''))) {
      throw new Error(`pictures.csv, line ${i + 2}: ${line}`)
    }
    return {
      source: source as Source,
      standard: standard === '1',
      name,
      offset: Number(offset),
      length: Number(length),
      sha256: sha256 as string,
      rowSha256: rowSha256 ?? '',
    }
  })
}

/**
 * The pictures of the photo sets: the standard rows of `pictures.csv`; with `full`, all of its rows
 * plus every other row of SmartDoc. Those are not in the file (33,159 lines more), so they come
 * without checksums.
 */
export function loadEntries(full: boolean): Entry[] {
  const listed = parseEntries(readFileSync(new URL('../pictures.csv', import.meta.url), 'utf8'))
  if (!full) return listed.filter((e) => e.standard)
  const names = new Set(listed.map((e) => `${e.source}/${e.name}`))
  const rest = (['smartdoc15-ch1', 'smartdoc15-ch2'] as const).flatMap((source) =>
    Array.from({ length: SOURCES[source].rows }, (_, row) => String(row))
      .filter((name) => !names.has(`${source}/${name}`))
      .map((name) => ({
        source,
        standard: false,
        name,
        offset: 0,
        length: 0,
        sha256: '',
        rowSha256: '',
      })),
  )
  return [...listed, ...rest]
}

/** The four points in clockwise order on screen (y down), from whatever order a set lists them in. */
export function clockwise(points: readonly Pt[]): Quad4 {
  if (points.length !== 4) throw new Error(`a page with ${points.length} corners`)
  const cx = points.reduce((s, p) => s + p.x, 0) / 4
  const cy = points.reduce((s, p) => s + p.y, 0) / 4
  const angle = (p: Pt) => Math.atan2(p.y - cy, p.x - cx)
  return [...points].sort((a, b) => angle(a) - angle(b)) as unknown as Quad4
}

/**
 * Where the pictures are kept: `tools/benchmark/pictures` (git-ignored, never published), or the folder
 * `$RNSCANNER_BENCH_DIR` names, to share one copy between checkouts.
 */
export const picturesDir = () =>
  // `||`: an empty value (an unset shell variable's) would put the photos under the current folder.
  process.env.RNSCANNER_BENCH_DIR || fileURLToPath(new URL('../pictures', import.meta.url))

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
/** Whether the folder has the file with the right content; one damaged or of another version is not. */
const have = (path: string, expected: string) =>
  existsSync(path) && (expected === '' || sha256(readFileSync(path)) === expected)

/** @throws when `bytes` are not the file that was measured before: scores would not compare. */
function check(name: string, bytes: Uint8Array, expected: string): void {
  const actual = sha256(bytes)
  if (expected === '' || actual === expected) return
  throw new Error(`${name}: sha256 ${actual} instead of ${expected}. The source has changed.`)
}

/**
 * The bytes at `url` (`length` of them from `offset`, when given). Waits and tries again when the
 * host says there were too many requests (Zenodo allows 133 a minute, Hugging Face fewer) or fails.
 *
 * @throws (rejects) after eight attempts.
 */
async function download(url: string, offset = 0, length = 0): Promise<Uint8Array> {
  // Zenodo answers 429 to clients that do not present themselves as a browser.
  const headers: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (react-native-scanner benchmark)',
  }
  if (length > 0) headers.Range = `bytes=${offset}-${offset + length - 1}`
  let problem = ''
  for (let attempt = 0; attempt < 8; attempt++) {
    let waitS = 2 ** attempt
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) })
      // Without 206 the host ignored the range and would send the whole archive.
      if (response.status === (length > 0 ? 206 : 200)) return await response.bytes()
      problem = `HTTP ${response.status}`
      await response.body?.cancel()
      const retryAfter = Number(response.headers.get('retry-after'))
      if (response.status === 429) waitS = Math.max(1, retryAfter || waitS)
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e)
    }
    // No wait after the last attempt: only the error is left.
    if (attempt < 7) await Bun.sleep(waitS * 1000)
  }
  throw new Error(`${url}: ${problem}`)
}

/** Writes a file under a temporary name first, so an interrupted download leaves none. */
function keep(path: string, bytes: Uint8Array | string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.partial`, bytes)
  renameSync(`${path}.partial`, path)
}

/** Files with the annotations of a whole set, inside its archive. */
const ANNOTATIONS: Partial<
  Record<Source, [name: string, offset: number, length: number, sha256: string][]>
> = {
  rwmd: [
    [
      'labels.json',
      652159601,
      115412,
      '2a34ae9224e3047882b8ce4d25ba934b8b056982a705ea1a2c955aab7b5c2ef8',
    ],
  ],
  midv2020: [
    [
      'alb_id.json',
      1024,
      63163,
      '26415f92261b2c2045a39bfb631574a595f81ec44e505eb0f3c03037fea3ec2e',
    ],
    [
      'rus_internalpassport.json',
      65024,
      63350,
      '054299590fe7db1aee0384957c001bdd201cc8e512fa712b51bdcb6815f4d602',
    ],
    [
      'est_id.json',
      129024,
      63532,
      '9c5de7b603f63e74617a6e2a2daa133f7c74c564423e61375d4da76d054414e9',
    ],
    [
      'lva_passport.json',
      193536,
      63093,
      '4696e995c58aed008504aa60d30f5690659f5f38888b8e6c46e2cff2c913f805',
    ],
    [
      'grc_passport.json',
      257536,
      63155,
      '9fb0311a04db7fca3846ea9fdf4471a2ae7bf3414e6a395a81ec6b4dd07c682a',
    ],
    [
      'aze_passport.json',
      321536,
      63131,
      'acc477f5598c776d62cda9983ed1f1f8eb90e5f3ca527bb0f623c8b8be9c6ccf',
    ],
    [
      'esp_id.json',
      385536,
      63253,
      'b34ee413c235f5b753d1d5ae05c9a37706a79710b427da28423f3babe4d4e976',
    ],
    [
      'fin_id.json',
      449536,
      63616,
      '7623044c4a30971599b00def23c2ce99174ea01ebbc2248a737a884eaab82549',
    ],
    [
      'srb_passport.json',
      514048,
      63123,
      '7284c56a3e2365b2d1ba1ef0936f90efb213ace5b454500bbbcb9f71d2fd37d9',
    ],
    [
      'svk_id.json',
      578048,
      63135,
      '15226fbb9271543579543fcd49dee0461694316f965afdbead47fc3b32387c96',
    ],
  ],
}

/** The picture's file and its annotation in the cache folder `cache`. */
const pictureFile = (cache: string, e: Entry) => join(cache, e.source, 'pictures', e.name)
const rowFile = (cache: string, e: Entry) => join(cache, e.source, 'rows', `${e.name}.json`)

/** Downloads one picture (and its row, for SmartDoc) and checks it. */
async function fetchPicture(cache: string, e: Entry): Promise<void> {
  const path = pictureFile(cache, e)
  const { url } = SOURCES[e.source]
  let bytes: Uint8Array
  if (isRow(e.source)) {
    // A row of the mirror's test part: the picture's address (signed, valid for a while) and the rest.
    const api = `https://datasets-server.huggingface.co/rows?dataset=${encodeURIComponent(url)}&config=default&split=test&offset=${e.name}&length=1`
    const { rows } = JSON.parse(new TextDecoder().decode(await download(api)))
    const { image, corners, text } = rows[0].row
    bytes = await download(image.src)
    const row = new TextEncoder().encode(JSON.stringify({ corners, text }))
    check(`${e.source}/${e.name}: corners and text`, row, e.rowSha256)
    keep(rowFile(cache, e), row)
  } else if (e.source === 'open-images') bytes = await download(url + e.name)
  else {
    bytes = await download(url, e.offset, e.length)
    // Entries of RWMD's zip are deflated, those of MIDV's tar are not.
    if (e.source === 'rwmd') bytes = inflateRawSync(bytes)
  }
  check(`${e.source}/${e.name}`, bytes, e.sha256)
  keep(path, bytes)
}

/**
 * Downloads the pictures of `entries` that the cache folder does not have, several at a time. The ones
 * it has are checked by their sha256 first, and downloaded again when it differs.
 */
export async function fetchPictures(entries: readonly Entry[], cache: string): Promise<void> {
  for (const source of new Set(entries.map((e) => e.source))) {
    for (const [name, offset, length, hash] of ANNOTATIONS[source] ?? []) {
      const path = join(cache, source, name)
      if (have(path, hash)) continue
      const packed = await download(SOURCES[source].url, offset, length)
      const bytes = source === 'rwmd' ? inflateRawSync(packed) : packed
      check(`${source}/${name}`, bytes, hash)
      keep(path, bytes)
    }
    const rows = isRow(source)
    const left = entries.filter(
      (e) =>
        e.source === source &&
        !(have(pictureFile(cache, e), e.sha256) && (!rows || have(rowFile(cache, e), e.rowSha256))),
    )
    if (left.length > 0)
      console.log(`${SOURCES[source].title}: ${left.length} pictures to download`)
    // Hugging Face answers 429 to more than about two at a time.
    const lanes = rows ? 2 : 8
    await Promise.all(
      Array.from({ length: lanes }, async () => {
        for (let e = left.pop(); e; e = left.pop()) await fetchPicture(cache, e)
      }),
    )
  }
}

/** One picture's file from the cache, as `fetchPictures` left it. */
export const readFile = (e: Entry, cache: string) => readFileSync(pictureFile(cache, e))

/** Reads what the sets say about their pictures; keeps each annotation file once read. */
export function truths(cache: string): (e: Entry) => Truth {
  const files = new Map<string, unknown>()
  const json = <T>(path: string): T => {
    if (!files.has(path)) files.set(path, JSON.parse(readFileSync(path, 'utf8')))
    return files.get(path) as T
  }
  const points = (list: readonly (readonly [number, number])[]) =>
    clockwise(list.map(([x, y]) => ({ x, y })))
  return (e) => {
    if (e.source === 'open-images') return { quad: null, text: null }
    if (e.source === 'rwmd') {
      const quad = json<Record<string, [number, number][]>>(join(cache, 'rwmd/labels.json'))[e.name]
      if (!quad) throw new Error(`rwmd/${e.name}: no corners`)
      return { quad: points(quad), text: null }
    }
    if (e.source === 'midv2020') return { quad: midvQuad(json, cache, e.name), text: null }
    const row = JSON.parse(readFileSync(rowFile(cache, e), 'utf8')) as {
      corners?: [number, number][]
      text?: string
    }
    return { quad: row.corners ? points(row.corners) : null, text: row.text ?? null }
  }
}

/** The document's corners in MIDV-2020's annotation file of its type (VGG Image Annotator's format). */
function midvQuad(json: <T>(path: string) => T, cache: string, name: string): Quad4 {
  const [type, file] = name.split('/') as [string, string]
  type Region = {
    region_attributes: { field_name?: string }
    shape_attributes: { all_points_x: number[]; all_points_y: number[] }
  }
  const all = json<{
    _via_img_metadata: Record<string, { filename: string; regions: Region[] }>
  }>(join(cache, 'midv2020', `${type}.json`))
  const image = Object.values(all._via_img_metadata).find((v) => v.filename === file)
  const shape = image?.regions.find((r) => r.region_attributes.field_name === 'doc_quad')
  if (!shape) throw new Error(`midv2020/${name}: no corners`)
  const { all_points_x: xs, all_points_y: ys } = shape.shape_attributes
  return clockwise(xs.map((x, i) => ({ x, y: ys[i] as number })))
}
