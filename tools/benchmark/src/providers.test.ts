// docs/PROVIDERS.md and its charts must match what the committed results generate. Cheap: it reads
// JSON files and runs `bun fmt` on one page, no model and no dataset.

import { expect, test } from 'bun:test'
import { generate, loadInputs, outdated, renderPage } from './providers'

test('docs/PROVIDERS.md and its charts are up to date with the results (bun run providers:report)', () => {
  expect(outdated()).toEqual([])
})

test('the size chart has one line per model and pose, the default drawn last', () => {
  const inputs = loadInputs()
  const svg = generate(inputs)['docs/providers-sizes.svg'] as string
  const withSizes = inputs.models.filter((m) => m.results.sizes).length
  expect((svg.match(/<polyline /g) ?? []).length).toBe(2 * withSizes)
  const lines = [...svg.matchAll(/<polyline [^>]*stroke-width="([\d.]+)"/g)].map((m) => m[1])
  if (withSizes > 0) expect(lines.at(-1)).toBe('3.5')
})

test('a synthetic result of one scene in N is refused: the page counts the whole set', () => {
  const inputs = loadInputs()
  const model = inputs.models.find((m) => m.results.synthetic)
  if (!model?.results.synthetic) throw new Error('no committed synthetic result')
  model.results.synthetic = { ...model.results.synthetic, every: 2 }
  expect(() => renderPage(inputs)).toThrow('--every 2')
})
