import { describe, expect, test } from 'bun:test'
import { ManifestError, parseManifest } from './manifest'

const docaligner: unknown = await Bun.file(
  new URL('../../models/docaligner-fastvit-t8/manifest.json', import.meta.url),
).json()

/** A deep copy of the DocAligner manifest with one field removed. */
function without(path: string): unknown {
  const copy = structuredClone(docaligner) as Record<string, Record<string, unknown>>
  const [head, tail] = path.split('.') as [string, string | undefined]
  if (tail === undefined) delete copy[head]
  else delete copy[head]?.[tail]
  return copy
}

function fieldOf(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    if (e instanceof ManifestError) return e.field
    throw e
  }
  return undefined
}

describe('parseManifest', () => {
  test('a valid manifest round-trips', () => {
    expect(parseManifest(docaligner)).toEqual(docaligner as never)
  })

  // The library must refuse a model whose license or checksum is unknown.
  test('missing license.weights throws naming it', () => {
    expect(fieldOf(() => parseManifest(without('license.weights')))).toBe('license.weights')
  })

  test('missing sha256 throws naming it', () => {
    expect(fieldOf(() => parseManifest(without('sha256')))).toBe('sha256')
  })
})

describe('DocAligner FastViT-T8 manifest', () => {
  // The model was trained on BGR input. On clear photos RGB input still finds the document, so
  // the end-to-end test cannot catch a wrong value here; this pins it.
  test('declares BGR input', () => {
    expect(parseManifest(docaligner).input.channels).toBe('BGR')
  })
})
