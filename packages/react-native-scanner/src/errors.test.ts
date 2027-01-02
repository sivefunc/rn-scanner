import { expect, test } from 'bun:test'
import { coded, ScannerError, scannerError, withCode } from './errors'

test('a code crosses what only carries text', () => {
  const there = withCode(
    new ScannerError('download-refused', 'cannot fetch a.onnx: HTTP 404'),
    'model-open',
  )
  expect(there).toBe('[download-refused] cannot fetch a.onnx: HTTP 404')
  const back = scannerError(new Error(there), 'model-open')
  expect([back.code, back.message]).toEqual(['download-refused', 'cannot fetch a.onnx: HTTP 404'])
})

test('reads the code of a native exception, whatever Nitro writes before it', () => {
  const thrown = new Error(
    'DocumentDetector.configure(...): [model-missing] there is no file the app can read at /a b/m.onnx',
  )
  const error = scannerError(thrown, 'model-open')
  expect(error.code).toBe('model-missing')
  expect(error.message).toBe('there is no file the app can read at /a b/m.onnx')
  expect(error.cause).toBe(thrown)
})

test('a text in brackets that is no code stays in the message', () => {
  const error = scannerError(new Error('bad shape [batch] of x'), 'model-open')
  expect([error.code, error.message]).toEqual(['model-open', 'bad shape [batch] of x'])
})

test('the innermost code wins', async () => {
  const failing = coded('capture-photo', () =>
    coded('capture-save', () => {
      throw new Error('disk full')
    }),
  )
  await expect(failing).rejects.toMatchObject({ code: 'capture-save', message: 'disk full' })
})
