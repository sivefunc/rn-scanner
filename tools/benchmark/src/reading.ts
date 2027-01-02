// The last step a user cares about: can the straightened page be read? The library cuts the page out
// with the corners a model found, Tesseract reads it, and the text is compared with the page's.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import jpeg from 'jpeg-js'
import { detectorModel } from '@sivefunc/react-native-scanner/src/detectorModel'
import type { ModelManifest } from '@sivefunc/react-native-scanner/src/manifest'
import type { Quad } from '@sivefunc/react-native-scanner/src/types'
import { createEngine } from '@sivefunc/react-native-scanner/src/web/engine'
import { loadCore } from '@sivefunc/react-native-scanner/src/web/loadCore'
import type { Pixels } from './pipeline'

/** A page counts as readable when at most this share of its letters is wrong. */
export const READABLE_CER = 0.05

/** Tesseract's version, or null when it is not installed. */
export function tesseractVersion(): string | null {
  if (!Bun.which('tesseract')) return null
  const { stdout } = Bun.spawnSync(['tesseract', '--version'])
  return /tesseract v?([\d.]+)/.exec(stdout.toString())?.[1] ?? null
}

/**
 * Character error rate: the fewest letters to insert, delete or replace to turn `read` into `truth`,
 * over the length of `truth` (so above 1 is possible). Case and the kind of white space do not count.
 */
export function characterErrorRate(read: string, truth: string): number {
  const clean = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim()
  const [a, b] = [clean(read), clean(truth)]
  if (b.length === 0) throw new Error('no text to compare with')
  // Levenshtein distance, two rows at a time.
  let above = Uint32Array.from({ length: b.length + 1 }, (_, i) => i)
  let row = new Uint32Array(b.length + 1)
  for (let i = 1; i <= a.length; i++) {
    row[0] = i
    const letter = a.charCodeAt(i - 1)
    for (let j = 1; j <= b.length; j++) {
      const replace = (above[j - 1] as number) + (letter === b.charCodeAt(j - 1) ? 0 : 1)
      row[j] = Math.min((above[j] as number) + 1, (row[j - 1] as number) + 1, replace)
    }
    ;[above, row] = [row, above]
  }
  return (above[b.length] as number) / b.length
}

/** Straightens and reads pages. */
export interface Reader {
  /** The text Tesseract finds in the page `quad` cuts out of `image`, English, layout detected. */
  read(image: Pixels, quad: Quad): string
  /** Deletes its temporary folder. */
  close(): void
}

/** A reader on the library's own warp. `manifest` is any valid one: no model is run. */
export async function createReader(manifest: ModelManifest): Promise<Reader> {
  const engine = createEngine(await loadCore(), detectorModel(manifest), async () => ({}))
  const dir = mkdtempSync(join(tmpdir(), 'react-native-scanner-reading-'))
  const file = join(dir, 'page.jpg')
  return {
    read(image, quad) {
      const page = engine.warpImage(image, quad, 'color')
      const rgba = { data: Buffer.from(page.buffer), width: page.width, height: page.height }
      writeFileSync(file, jpeg.encode(rgba, 90).data)
      const run = Bun.spawnSync(['tesseract', file, '-', '-l', 'eng', '--psm', '3'], {
        // One thread each: the benchmark already runs several processes.
        env: { ...process.env, OMP_THREAD_LIMIT: '1' },
      })
      if (run.exitCode !== 0) throw new Error(`tesseract: ${run.stderr.toString().trim()}`)
      return run.stdout.toString()
    },
    close: () => rmSync(dir, { recursive: true, force: true }),
  }
}
