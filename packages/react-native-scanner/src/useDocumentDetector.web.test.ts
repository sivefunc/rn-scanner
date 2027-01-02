/// <reference types="bun" />
// The camera loop of the web detector, against a fake video.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { WebDocumentDetector } from './detector.web'
import { feedVideo } from './useDocumentDetector.web'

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

test('a frame that cannot be read is skipped, and the next ones still arrive', () => {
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

test('a browser that does not tell when the video shows a frame still feeds the detector', () => {
  const saved = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame]
  let painted = (_: number) => {}
  const paint = () => painted(0)
  globalThis.requestAnimationFrame = (f) => {
    painted = f
    return 7
  }
  const cancelled: number[] = []
  globalThis.cancelAnimationFrame = (handle) => cancelled.push(handle ?? 0)
  try {
    const video = { videoWidth: 640, currentTime: 0 }
    let frames = 0
    const detector = { busy: false, enqueue: () => ++frames } as unknown as WebDocumentDetector
    const stop = feedVideo(detector, video as HTMLVideoElement)
    paint()
    expect(frames).toBe(0) // the video has not moved
    video.currentTime = 0.1
    paint()
    paint()
    expect(frames).toBe(1)
    video.currentTime = 0.2
    paint()
    expect(frames).toBe(2)
    stop()
    expect(cancelled).toEqual([7])
  } finally {
    ;[globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = saved as [
      typeof requestAnimationFrame,
      typeof cancelAnimationFrame,
    ]
  }
})
