import { expect, test } from 'bun:test'
import { NOT_LOADED, RELEASED, resultError } from './resultError'

test('the native detector gives the same text for a missing model', async () => {
  const cpp = await Bun.file(new URL('../cpp/HybridDocumentDetector.cpp', import.meta.url)).text()
  expect(cpp).toContain(`"${NOT_LOADED}"`)
})

test('a detection error is reported; none, and a model that is loading or being replaced, are not', () => {
  expect(resultError({ error: 'ONNX Runtime: out of memory' })).toBe('ONNX Runtime: out of memory')
  expect(resultError({ error: NOT_LOADED })).toBeNull()
  expect(resultError({ error: RELEASED })).toBeNull()
  expect(resultError({})).toBeNull()
  expect(resultError(null)).toBeNull()
})
