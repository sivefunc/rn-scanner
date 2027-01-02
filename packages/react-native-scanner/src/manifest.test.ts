import { describe, expect, test } from 'bun:test'
import { ManifestError, parseManifest } from './manifest'

const docaligner: unknown = await Bun.file(
  new URL('../../models/docaligner-fastvit-t8/manifest.json', import.meta.url),
).json()

/** A deep copy of the DocAligner manifest with `field` (`a` or `a.b`) set to `value`. */
function withField(path: string, value: unknown): unknown {
  const copy = structuredClone(docaligner) as Record<string, Record<string, unknown>>
  const [head, tail] = path.split('.') as [string, string | undefined]
  if (tail === undefined) (copy as Record<string, unknown>)[head] = value
  else (copy[head] as Record<string, unknown>)[tail] = value
  return copy
}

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

  // The file is downloaded from it and is never committed.
  test('missing url throws naming it', () => {
    expect(fieldOf(() => parseManifest(without('url')))).toBe('url')
  })

  // React Native's global URL (Libraries/Blob/URL.js) has no static `canParse` and accepts any
  // string; the parser must not depend on either.
  test("parses with React Native's URL class, and still refuses a URL that is not https", () => {
    const original = globalThis.URL
    class ReactNativeUrl {
      constructor(readonly href: string) {}
    }
    globalThis.URL = ReactNativeUrl as unknown as typeof URL
    try {
      expect(parseManifest(docaligner)).toEqual(docaligner as never)
      expect(fieldOf(() => parseManifest(withField('url', 'http://example.com/m.onnx')))).toBe(
        'url',
      )
    } finally {
      globalThis.URL = original
    }
  })

  test('refuses values the pipeline would misread', () => {
    const bad: [string, unknown][] = [
      ['url', 'http://example.com/model.onnx'],
      ['url', 'model.onnx'],
      ['url', 'https://'],
      ['url', 'https://@'],
      ['url', 'https://:443/model.onnx'],
      ['url', 'https://example.com/a model.onnx'],
      ['file', '../model.onnx'],
      ['file', 'models/model.onnx'],
      ['file', '..'],
      ['input.scale', 0],
      ['input.pad', 300],
      ['input.pad', 1.5],
    ]
    for (const [field, value] of bad) {
      expect(fieldOf(() => parseManifest(withField(field, value)))).toBe(field)
    }
  })

  test('a heatmap model needs decoder.threshold', () => {
    expect(fieldOf(() => parseManifest(without('decoder')))).toBe('decoder')
    for (const bad of [without('decoder.threshold'), withField('decoder.threshold', 1.5)]) {
      expect(fieldOf(() => parseManifest(bad))).toBe('decoder.threshold')
    }
  })

  describe('coords output', () => {
    const points = {
      kind: 'coords',
      name: 'points',
      layout: 'xy',
      order: ['TL', 'TR', 'BR', 'BL'],
      presence: { name: 'has_obj', threshold: 0.5 },
    }
    /** The DocAligner manifest with `output` replaced and no `decoder`. */
    const coords = (output: Record<string, unknown>): unknown => {
      const copy = structuredClone(docaligner) as Record<string, unknown>
      delete copy.decoder
      copy.output = output
      return copy
    }

    test('is accepted, with or without a presence output', () => {
      expect(parseManifest(coords(points)).output).toEqual(points as never)
      const { presence: _, ...bare } = points
      expect(parseManifest(coords(bare)).output).toEqual(bare as never)
      expect(parseManifest(coords(points)).decoder).toBeUndefined()
    })

    test('refuses an order that is not a permutation of the four corners', () => {
      const orders: unknown[] = [
        ['TL', 'TR', 'BR', 'TR'],
        ['TL', 'TR', 'BR'],
        ['TL', 'TR', 'BR', 'BL', 'TL'],
        ['TL', 'TR', 'BR', 'XX'],
        'TL,TR,BR,BL',
        undefined,
      ]
      for (const order of orders) {
        expect(fieldOf(() => parseManifest(coords({ ...points, order })))).toBe('output.order')
      }
    })

    test('refuses a bad layout or presence', () => {
      expect(fieldOf(() => parseManifest(coords({ ...points, layout: 'x,y' })))).toBe(
        'output.layout',
      )
      const presence = (p: unknown) =>
        fieldOf(() => parseManifest(coords({ ...points, presence: p })))
      expect(presence({ name: 'has_obj', threshold: 1.5 })).toBe('output.presence.threshold')
      expect(presence({ threshold: 0.5 })).toBe('output.presence.name')
      expect(presence('has_obj')).toBe('output.presence')
    })
  })
})
