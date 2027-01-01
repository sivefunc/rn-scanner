/// <reference types="bun" />
// The camera loop of the web detector, against a fake video.
import { afterAll, beforeAll, expect, mock, test } from 'bun:test'
import type { WebDocumentDetector } from './detector.web'

// The prebuilt worker script is not needed (and may not be built): no worker is started.
mock.module('../wasm/worker-source.js', () => ({ default: '' }))
mock.module('../wasm/worker-source-cpu.js', () => ({ default: '' }))
mock.module('../wasm/worker-source-jspi.js', () => ({ default: '' }))

let unreadable = false
class FakeVideoFrame {
  constructor() {
    if (unreadable) throw new DOMException('no current frame', 'InvalidStateError')
  }
}
const saved = globalThis.VideoFrame
beforeAll(() => {
  Object.assign(globalThis, { VideoFrame: FakeVideoFrame })
})
afterAll(() => {
  Object.assign(globalThis, { VideoFrame: saved })
})

test('a frame that cannot be read is skipped, and the next ones still arrive', async () => {
  const { feedVideo } = await import('./useDocumentDetector.web')
  let callback: (() => void) | null = null
  const video = {
    videoWidth: 640,
    requestVideoFrameCallback(f: () => void) {
      callback = f
      return 1
    },
    cancelVideoFrameCallback() {},
  } as unknown as HTMLVideoElement
  /** The browser presents a frame: the callback registered last runs, once. */
  const present = () => {
    const f = callback
    callback = null
    f?.()
  }
  let frames = 0
  const detector = {
    busy: false,
    enqueue() {
      frames++
      return true
    },
  } as unknown as WebDocumentDetector

  const stop = feedVideo(detector, video)
  present()
  unreadable = true
  present()
  unreadable = false
  present()
  expect(frames).toBe(2)
  stop()
  present()
  expect(frames).toBe(2)
})
