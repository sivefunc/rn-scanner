// Which native bitmaps a capture frees, and when, against fakes of the native modules.
import { beforeEach, expect, mock, test } from 'bun:test'
import { type CaptureOptions, NO_DETECTION, type Page } from './page'

const log: string[] = []
let fail: { save?: boolean; detect?: string } = {}
/** A native image that logs what happens to it. */
const image = (name: string) => ({
  width: 300,
  height: 400,
  async saveToTemporaryFileAsync() {
    await Bun.sleep(5)
    log.push(`${name} saved`)
    return `/${name}.jpg`
  },
  rotateAsync: async () => image('upright'),
  dispose: () => log.push(`${name} freed`),
})
mock.module('react-native', () => ({ Platform: { OS: 'ios' } }))
mock.module('react-native-vision-camera', () => ({ CommonResolutions: {} }))
mock.module('react-native-nitro-image', () => ({
  Images: { loadFromRawPixelDataAsync: async () => image('page') },
}))

const photoOutput = {
  capturePhoto: async () => ({
    orientation: 'right',
    isMirrored: false,
    toImageAsync: async () => image('photo image'),
    dispose: () => log.push('photo freed'),
  }),
}
const detector = {
  detectImage: async () => ({
    found: false,
    quad: null,
    error: fail.detect,
    timings: { ...NO_DETECTION, inferMs: 7 },
  }),
  warpImage: async () => {
    if (fail.save) throw new Error('cannot warp')
    const timings = { copyMs: 1, warpMs: 2, filterMs: 3 }
    return { buffer: new ArrayBuffer(4), width: 1, height: 1, timings }
  },
}
const options: CaptureOptions = { filter: 'color', detectorId: 'test', live: null }

/** `capturePage` on the fakes. The path is not a literal: capture.ts has React Native's types. */
async function capture(): Promise<Page> {
  const path: string = './capture'
  const { capturePage } = await import(path)
  return capturePage(photoOutput, detector, options)
}

beforeEach(() => {
  log.length = 0
  fail = {}
})

test('every bitmap of a capture is freed, after its last use', async () => {
  const page = await capture()
  expect(page).toMatchObject({ originalUri: 'file:///upright.jpg', croppedUri: 'file:///page.jpg' })
  // One search (no live quad), its time and the warp's as the detector gave them.
  expect(page.timings.find.inferMs).toBe(7)
  expect(page.timings.warp).toEqual({ copyMs: 1, warpMs: 2, filterMs: 3 })
  expect(page.timings.totalMs).toBeGreaterThanOrEqual(page.timings.saveOriginalMs)
  expect([...log].sort()).toEqual([
    'page freed',
    'page saved',
    'photo freed',
    'photo image freed',
    'upright freed',
    'upright saved',
  ])
  expect(log.indexOf('page freed')).toBeGreaterThan(log.indexOf('page saved'))
  expect(log.indexOf('upright freed')).toBeGreaterThan(log.indexOf('upright saved'))
})

test('when the warp fails, the photo is not freed while it is still being saved', async () => {
  fail = { save: true }
  await expect(capture()).rejects.toThrow('cannot warp')
  expect(log).toEqual(['photo image freed', 'upright saved', 'upright freed', 'photo freed'])
})

test('a detector that fails rejects the capture instead of giving the whole photo as a page', async () => {
  fail = { detect: 'ONNX Runtime: out of memory' }
  await expect(capture()).rejects.toThrow('out of memory')
  expect(log).toEqual(['photo image freed', 'upright freed', 'photo freed'])
})
