// model:check's verdicts. The pure parts always run; the run on DocAligner FastViT-T8 needs
// `bun run wasm:build` and the model file (`bun run model:fetch packages/models/docaligner-fastvit-t8`)
// and is skipped without them, unless REQUIRE_MODEL is set (as in CI). It takes a few minutes: it
// draws 100 synthetic scenes.

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  checkModelPackage,
  checkSmoke,
  diagnoseSmoke,
  type SmokeCase,
  type SmokeVerdict,
} from './check'

const cases = (errors: (number | null)[]): SmokeCase[] => errors.map((e) => ({ cornerErrPct: e }))

describe('checkSmoke', () => {
  test('passes when the median corner error is at most 5 %', () => {
    expect(checkSmoke(cases([1, 2, 2.5]))).toEqual({ pass: true, medianCornerErrPct: 2, found: 3 })
    expect(checkSmoke(cases([2, 4.5, 6]))).toEqual({
      pass: true,
      medianCornerErrPct: 4.5,
      found: 3,
    })
    expect(checkSmoke(cases([4, 6, 7]))).toEqual({ pass: false, medianCornerErrPct: 6, found: 3 })
  })

  test('a page with no quad counts as an infinite error', () => {
    expect(checkSmoke(cases([1, null, 2, null]))).toEqual({
      pass: false,
      medianCornerErrPct: Number.POSITIVE_INFINITY,
      found: 2,
    })
    expect(checkSmoke(cases([1, 2, null]))).toEqual({ pass: true, medianCornerErrPct: 2, found: 2 })
  })

  test('no pages fails', () => {
    expect(checkSmoke([]).pass).toBe(false)
  })
})

describe('diagnoseSmoke', () => {
  const v = (found: number, median: number): SmokeVerdict => ({
    pass: median <= 3,
    medianCornerErrPct: median,
    found,
  })

  test('names a variant only when it finds at least 10 more pages and has a lower median', () => {
    expect(diagnoseSmoke(v(5, Infinity), v(45, 0.5), v(0, Infinity))).toBe('channels')
    expect(diagnoseSmoke(v(5, Infinity), v(0, Infinity), v(45, 0.5))).toBe('corner-order')
    // 9 more pages is not enough, even with a lower median.
    expect(diagnoseSmoke(v(20, Infinity), v(29, 4), v(0, Infinity))).toBe(null)
    // 10 more pages but a median no lower.
    expect(diagnoseSmoke(v(0, Infinity), v(10, Infinity), v(0, Infinity))).toBe(null)
    expect(diagnoseSmoke(v(20, 3.5), v(30, 3.5), v(0, Infinity))).toBe(null)
  })

  test('when both variants are clearly better, the lower median wins', () => {
    expect(diagnoseSmoke(v(0, Infinity), v(40, 1.2), v(40, 0.8))).toBe('corner-order')
    expect(diagnoseSmoke(v(0, Infinity), v(40, 0.8), v(40, 1.2))).toBe('channels')
  })
})

const t8 = fileURLToPath(
  new URL('../../../packages/models/docaligner-fastvit-t8/', import.meta.url),
)
const t8Manifest = JSON.parse(readFileSync(join(t8, 'manifest.json'), 'utf8')) as {
  file: string
  input: Record<string, unknown>
}
const wasmPath = fileURLToPath(
  new URL('../../../packages/react-native-scanner/wasm/core.wasm', import.meta.url),
)
const missing = [
  existsSync(wasmPath) ? null : 'core.wasm (run `bun run wasm:build`)',
  existsSync(join(t8, t8Manifest.file))
    ? null
    : `${t8Manifest.file} (run \`bun run model:fetch packages/models/docaligner-fastvit-t8\`)`,
].filter((m) => m !== null)
if (missing.length > 0 && process.env.REQUIRE_MODEL) {
  throw new Error(`model:check test needs ${missing.join(' and ')}`)
}

describe.skipIf(missing.length > 0)('model:check on DocAligner FastViT-T8', () => {
  // A wrong normalization T8 reacts to: values 0..255 instead of 0..1. (A wrong channel order it
  // barely reacts to, see docs/ADDING-A-MODEL.md.) Measured: 0 of 50 easy pages found, against 34
  // with the manifest's scale.
  test(
    'input.scale 1 instead of 1/255 fails the smoke, and the line points at the preprocessing',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'react-native-scanner-check-'))
      try {
        const manifest = { ...t8Manifest, input: { ...t8Manifest.input, scale: 1 } }
        writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
        symlinkSync(join(t8, t8Manifest.file), join(dir, t8Manifest.file))
        const lines: string[] = []
        const ok = await checkModelPackage(dir, { log: (l) => lines.push(l) })
        expect(ok).toBe(false)
        const smoke = lines.find((l) => l.includes(' 4 smoke'))
        expect(smoke).toStartWith('FAIL')
        expect(smoke).toContain('Could not tell which field is wrong')
        expect(smoke).toContain('input.scale')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
    10 * 60_000,
  )
})
