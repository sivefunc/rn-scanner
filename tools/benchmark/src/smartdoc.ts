// SmartDoc 2015 Challenge 1 (CC BY 4.0), as extracted from `frames.tar.gz` of the dataset's
// v2.0.0 release: `metadata.csv.gz` plus `backgroundNN/<model>/frame_NNNN.jpeg`. Frames are
// 1920x1080; the ground truth is the page's four corners in their pixels.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Quad4 } from './metrics'

/** One annotated frame of SmartDoc. */
export interface SmartDocFrame {
  /** `backgroundNN/<model>/frame_NNNN`: the image path without its extension. */
  readonly id: string
  /** `background01` to `background05`. */
  readonly background: string
  /** Path of the JPEG on disk. */
  readonly path: string
  /** The page's corners in the frame's pixels, TL, TR, BR, BL of the page itself. */
  readonly gt: Quad4
  /** Width of the page in its own units (`model_width`, 2100 for A4). */
  readonly docW: number
  /** Height of the page in the same units (`model_height`, 2970 for A4). */
  readonly docH: number
}

/**
 * Parses SmartDoc's `metadata.csv` (header `bg_name,...,image_path,frame_index,model_width,
 * model_height,tl_x,tl_y,bl_x,bl_y,br_x,br_y,tr_x,tr_y`), keeping the frames whose index satisfies
 * `(frame_index - 1) % every === 0`. The CSV lists corners tl, bl, br, tr; they come out TL, TR,
 * BR, BL.
 *
 * @param dir The dataset directory; frame paths are resolved against it.
 * @param every Keep one frame in `every` of each clip (1 keeps all); a positive integer.
 * @throws when a column is missing or a value is not a number.
 */
export function parseMetadata(csv: string, dir: string, every: number): SmartDocFrame[] {
  if (!Number.isInteger(every) || every < 1) throw new Error(`every must be >= 1, got ${every}`)
  const lines = csv.split(/\r?\n/).filter((l) => l.length > 0)
  const header = (lines.shift() ?? '').split(',')
  const col = (name: string) => {
    const i = header.indexOf(name)
    if (i < 0) throw new Error(`SmartDoc metadata: no column '${name}'`)
    return i
  }
  const c = {
    bg: col('bg_name'),
    path: col('image_path'),
    index: col('frame_index'),
    w: col('model_width'),
    h: col('model_height'),
    tlx: col('tl_x'),
    tly: col('tl_y'),
    trx: col('tr_x'),
    try: col('tr_y'),
    brx: col('br_x'),
    bry: col('br_y'),
    blx: col('bl_x'),
    bly: col('bl_y'),
  }
  const frames: SmartDocFrame[] = []
  for (const line of lines) {
    const f = line.split(',')
    const num = (i: number) => {
      const text = f[i] ?? ''
      // Number('') and Number(' ') are 0: a blank field must not read as a coordinate or a size.
      const v = text.trim() === '' ? Number.NaN : Number(text)
      if (!Number.isFinite(v)) throw new Error(`SmartDoc metadata: '${text}' is not a number`)
      return v
    }
    if ((num(c.index) - 1) % every !== 0) continue
    const imagePath = f[c.path] ?? ''
    frames.push({
      id: imagePath.replace(/\.[^./]+$/, ''),
      background: f[c.bg] ?? '',
      path: join(dir, imagePath),
      gt: [
        { x: num(c.tlx), y: num(c.tly) },
        { x: num(c.trx), y: num(c.try) },
        { x: num(c.brx), y: num(c.bry) },
        { x: num(c.blx), y: num(c.bly) },
      ],
      docW: num(c.w),
      docH: num(c.h),
    })
  }
  return frames
}

/**
 * The frames of the SmartDoc copy in `dir`, in the order of its metadata (background, document,
 * frame index), subsampled with `every` as in `parseMetadata`.
 */
export async function* loadSmartDoc(dir: string, every: number): AsyncIterable<SmartDocFrame> {
  const csv = gunzipSync(readFileSync(join(dir, 'metadata.csv.gz'))).toString('utf8')
  yield* parseMetadata(csv, dir, every)
}
